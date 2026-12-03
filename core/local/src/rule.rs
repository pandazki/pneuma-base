//! The content rule: which files under a directory are its content. Never the library's noise
//! (rule 7), nor the names the caller adds, nor what the named ignore file excludes, in each
//! directory where there is one. The storage applies the rule; it does not choose it.

use std::collections::HashSet;
use std::io::Read;
use std::os::fd::{AsRawFd, OwnedFd, RawFd};

use ignore::Match;
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use pneuma_base_storage::{ContentRule, Ctx, Failure, Kind, Place};

use crate::noise::Noise;
use crate::sys::{self, Errno, Listed, Stat};

/// A place the walked directory is, or will be once copied, in its area: the noise that applies
/// there (none in a record place's own area) and the name the area keeps out of its root level.
pub struct Side<'a> {
    pub noise: &'a Noise,
    pub base: Place,
    pub hidden: &'static str,
}

/// The rule as one walk applies it: what any of its sides leaves out is left out, so a copy
/// neither enters its source's noise nor puts noise where it lands.
pub struct Matcher<'a> {
    sides: &'a [Side<'a>],
    names: HashSet<&'a str>,
    ignore_file: Option<&'a str>,
}

impl<'a> Matcher<'a> {
    pub fn new(sides: &'a [Side<'a>], rule: &'a ContentRule) -> Matcher<'a> {
        Matcher {
            sides,
            names: rule.noise.iter().map(String::as_str).collect(),
            ignore_file: rule.ignore_file.as_deref(),
        }
    }
}

impl Matcher<'_> {
    /// The name of the ignore file the rule reads in each directory, if any.
    pub fn ignore_file(&self) -> Option<&str> {
        self.ignore_file
    }
}

/// One file of the content: its path under the walked directory.
pub struct Found {
    pub path: String,
    pub stat: Stat,
}

/// A directory of the content, given before what is in it.
pub struct FoundDir {
    pub path: String,
}

pub struct Walked {
    /// Sorted by the bytes of their paths.
    pub files: Vec<Found>,
    /// Every directory that holds content, outermost first, the walked one excluded.
    pub dirs: Vec<FoundDir>,
    pub bytes: u64,
    /// The paths of what the rule leaves out in the directories it entered: noise, the caller's
    /// names, what an ignore file excludes, links and devices. Never entered.
    pub left: Vec<String>,
}

fn unreadable(errno: Errno) -> Failure {
    Failure::unreadable(sys::errno_name(errno))
}

/// What a directory on the way down says about the paths under it.
struct Rules {
    path: String,
    /// The ignore file of this directory, if it has one.
    ignore: Option<Gitignore>,
}

/// A directory on the way down: open only while it or something below it is being listed.
struct Level {
    fd: OwnedFd,
    rules: Rules,
}

/// Lists the content of the directory open at `top`, depth first, never following a link and
/// never entering what the rule leaves out. Stops with `too_many` past `limit` files. Only the
/// directories from `top` to the one being listed are open at any time.
pub fn walk(top: OwnedFd, matcher: &Matcher, limit: u64, ctx: &Ctx) -> Result<Walked, Failure> {
    let mut walked = Walked {
        files: Vec::new(),
        dirs: Vec::new(),
        bytes: 0,
        left: Vec::new(),
    };
    let mut levels: Vec<Level> = Vec::new();
    let mut top = Some(top);
    // Each entry: the directory's name in its parent, its path, its depth.
    let mut stack: Vec<(String, String, usize)> = vec![(String::new(), String::new(), 0)];
    while let Some((name, path, depth)) = stack.pop() {
        ctx.check()?;
        levels.truncate(depth);
        let fd = match top.take() {
            Some(fd) => fd,
            None => {
                let parent = levels[depth - 1].fd.as_raw_fd();
                match sys::open_dir_at(parent, &sys::c_name(name.as_bytes())) {
                    Ok(fd) => fd,
                    Err(libc::ENOENT) => continue,
                    Err(errno) => return Err(unreadable(errno)),
                }
            }
        };
        let ignore = matcher
            .ignore_file
            .and_then(|file| read_ignore(fd.as_raw_fd(), file));
        let mut names: Vec<(String, Listed)> = sys::list(fd.as_raw_fd())
            .map_err(unreadable)?
            .into_iter()
            .filter_map(|(name, listed)| Some((String::from_utf8(name).ok()?, listed)))
            .collect();
        levels.push(Level {
            fd,
            rules: Rules {
                path: path.clone(),
                ignore,
            },
        });
        let dir = levels[depth].fd.as_raw_fd();
        names.sort_unstable_by(|a, b| a.0.cmp(&b.0));
        let mut subdirs = Vec::new();
        for (entry_name, listed) in names {
            let child = if path.is_empty() {
                entry_name.clone()
            } else {
                format!("{path}/{entry_name}")
            };
            if matches!(listed, Listed::Other)
                || leaves_out(matcher, levels.len(), &child, &entry_name)
            {
                walked.left.push(child);
                continue;
            }
            let listed = match listed {
                Listed::Unknown => match sys::stat_at(dir, &sys::c_name(entry_name.as_bytes())) {
                    Ok(stat) if stat.kind == Kind::File => Listed::File(stat),
                    Ok(stat) if stat.kind == Kind::Dir => Listed::Dir,
                    Ok(_) => {
                        walked.left.push(child);
                        continue;
                    }
                    Err(libc::ENOENT) => continue,
                    Err(errno) => return Err(unreadable(errno)),
                },
                known => known,
            };
            let rules = || levels.iter().map(|l| &l.rules);
            match listed {
                Listed::File(stat) if !ignored(rules(), &child, false) => {
                    if walked.files.len() as u64 >= limit {
                        return Err(Failure::too_many(limit + 1));
                    }
                    walked.bytes += stat.size;
                    walked.files.push(Found { path: child, stat });
                }
                Listed::Dir if !ignored(rules(), &child, true) => {
                    walked.dirs.push(FoundDir {
                        path: child.clone(),
                    });
                    subdirs.push((entry_name, child));
                }
                _ => walked.left.push(child),
            }
        }
        // Depth first, in name order: push in reverse so the first name is walked first.
        for (entry_name, child) in subdirs.into_iter().rev() {
            stack.push((entry_name, child, depth + 1));
        }
    }
    walked
        .files
        .sort_unstable_by(|a, b| a.path.as_bytes().cmp(b.path.as_bytes()));
    Ok(walked)
}

/// Whether the rule would count what is at `path` (a file, or a directory it would enter) under
/// the directory open at `top`, with the ignore files that directory and the ones on the way hold;
/// a directory on the way that is not there has none.
pub fn counted_at(top: RawFd, matcher: &Matcher, path: &str, is_dir: bool) -> bool {
    let segments: Vec<&str> = path.split('/').collect();
    let read = |fd: &OwnedFd| {
        matcher
            .ignore_file
            .and_then(|file| read_ignore(fd.as_raw_fd(), file))
    };
    let mut dir = sys::open_dir_at(top, &sys::c_name(b".")).ok();
    let mut levels = vec![Rules {
        path: String::new(),
        ignore: dir.as_ref().and_then(read),
    }];
    for (i, name) in segments.iter().enumerate() {
        let child = segments[..=i].join("/");
        let last = i + 1 == segments.len();
        if leaves_out(matcher, levels.len(), &child, name)
            || ignored(levels.iter(), &child, is_dir || !last)
        {
            return false;
        }
        if last {
            break;
        }
        dir = dir.and_then(|d| sys::open_dir_at(d.as_raw_fd(), &sys::c_name(name.as_bytes())).ok());
        levels.push(Rules {
            path: child,
            ignore: dir.as_ref().and_then(read),
        });
    }
    true
}

/// The caller's names, and on any side noise and what the area keeps out of its root; `depth` is
/// how many directories down from the walked one the name is listed, 1 for its own level.
fn leaves_out(matcher: &Matcher, depth: usize, child: &str, name: &str) -> bool {
    if matcher.names.contains(name) {
        return true;
    }
    matcher.sides.iter().any(|side| {
        if side.noise.is_noise_name(name)
            || (side.base.is_root() && depth == 1 && name == side.hidden)
        {
            return true;
        }
        let place = Place::parse(&if side.base.is_root() {
            child.to_owned()
        } else {
            format!("{}/{child}", side.base.as_str())
        });
        place.is_some_and(|p| side.noise.is_noise(&p))
    })
}

/// What the nearest ignore file that has a say about the path says.
fn ignored<'a>(
    levels: impl DoubleEndedIterator<Item = &'a Rules>,
    child: &str,
    is_dir: bool,
) -> bool {
    for level in levels.rev() {
        let Some(ignore) = &level.ignore else {
            continue;
        };
        let relative = if level.path.is_empty() {
            child
        } else {
            child
                .strip_prefix(level.path.as_str())
                .and_then(|r| r.strip_prefix('/'))
                .unwrap_or(child)
        };
        match ignore.matched(relative, is_dir) {
            Match::Ignore(_) => return true,
            Match::Whitelist(_) => return false,
            Match::None => {}
        }
    }
    false
}

fn read_ignore(dir: RawFd, name: &str) -> Option<Gitignore> {
    let file = sys::open_file_at(dir, &sys::c_name(name.as_bytes())).ok()?;
    let mut text = String::new();
    file.take(1 << 20).read_to_string(&mut text).ok()?;
    let mut builder = GitignoreBuilder::new("/");
    for line in text.lines() {
        let _ = builder.add_line(None, line);
    }
    builder.build().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matcher_of(text: &str) -> Gitignore {
        let mut builder = GitignoreBuilder::new("/");
        for line in text.lines() {
            builder.add_line(None, line).unwrap();
        }
        builder.build().unwrap()
    }

    #[test]
    fn the_nearest_ignore_file_decides() {
        let top = Rules {
            path: String::new(),
            ignore: Some(matcher_of("*.log\nbuild/\n")),
        };
        let sub = Rules {
            path: "keep".into(),
            ignore: Some(matcher_of("!important.log\n")),
        };
        let levels = [top, sub];
        assert!(ignored(levels[..1].iter(), "a.log", false));
        assert!(ignored(levels[..1].iter(), "build", true));
        assert!(!ignored(levels[..1].iter(), "build", false));
        assert!(!ignored(levels.iter(), "keep/important.log", false));
        assert!(ignored(levels.iter(), "keep/other.log", false));
        assert!(!ignored(levels.iter(), "keep/notes.md", false));
    }
}
