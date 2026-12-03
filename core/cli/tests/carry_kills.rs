//! A directory written over a directory, killed at each step of carrying what the rule does not
//! count (a debug build kills itself where `PNEUMA_BASE_CORE_STOP` says): the next write finishes
//! the carry or undoes the write, and nothing the rule does not count is lost.

use std::fs;
use std::path::Path;
use std::process::Command;

use pneuma_base_contract::harness::scratch;
use serde_json::{Value, json};

const BIN: &str = env!("CARGO_BIN_EXE_pneuma-base-core");

/// The answer of one run, or `None` when the process was killed before it answered.
fn run(root: &Path, op: &str, request: Value, stop: Option<&str>) -> Option<Value> {
    let mut command = Command::new(BIN);
    command.args([op, "--root", root.to_str().unwrap(), &request.to_string()]);
    if let Some(step) = stop {
        command.env("PNEUMA_BASE_CORE_STOP", step);
    }
    let output = command.output().unwrap();
    serde_json::from_slice(&output.stdout).ok()
}

const KEPT: [(&str, &str); 4] = [
    (".git/HEAD", "history"),
    ("a.local", "settings a"),
    ("b.local", "settings b"),
    ("secrets/key", "token"),
];

// The stop points exist only in a debug build; a release build has nothing to stop at.
#[cfg(debug_assertions)]
#[test]
fn a_carry_killed_at_any_step_is_finished_or_undone_by_the_next_write() {
    // The four entries are carried in name order: `.git`, `a.local`, `b.local`, `secrets`.
    let steps = [
        ("noted", "a"),
        ("swapped", "b"),
        ("carried-1", "b"),
        ("carried-2", "b"),
        ("carried-4", "b"),
        ("carried", "b"),
        ("unnoted", "b"),
    ];
    let rule = json!({ "noise": [".marker"], "ignore_file": ".gitignore" });
    for (step, after) in steps {
        let lib = scratch();
        let root = lib.path();
        let write = |path: &str, text: &str| {
            let at = root.join("item").join(path);
            fs::create_dir_all(at.parent().unwrap()).unwrap();
            fs::write(at, text).unwrap();
        };
        for (path, text) in KEPT {
            write(path, text);
        }
        write(".gitignore", "*.local\nsecrets/\n");
        write("v.txt", "a");
        let src = scratch();
        fs::write(src.path().join(".gitignore"), "*.local\nsecrets/\n").unwrap();
        fs::write(src.path().join("v.txt"), "b").unwrap();
        let glanced = run(root, "glance", json!({ "places": ["item"] }), None).unwrap();
        let token = glanced["entries"][0]["token"].clone();
        let request = json!({ "place": "item", "from": src.path(), "expect": token, "rule": rule });
        assert_eq!(
            run(root, "write", request, Some(step)),
            None,
            "{step}: killed"
        );

        let poke = json!({ "place": "poke", "from": { "data": "cA==" }, "expect": "empty" });
        assert_eq!(run(root, "write", poke, None).unwrap()["outcome"], "done");
        let read = |path: &str| fs::read_to_string(root.join("item").join(path)).ok();
        assert_eq!(read("v.txt").as_deref(), Some(after), "{step}");
        for (path, text) in KEPT {
            assert_eq!(read(path).as_deref(), Some(text), "{step}: {path}");
        }
        let content = run(
            root,
            "content",
            json!({ "place": "item", "rule": rule }),
            None,
        )
        .unwrap();
        assert_eq!(content["files"], 2, "{step}: {content}");
        let tmp = root.join(".pneuma-base/tmp");
        let left: Vec<_> = fs::read_dir(&tmp)
            .map(|d| d.flatten().map(|e| e.file_name()).collect())
            .unwrap_or_default();
        assert!(left.is_empty(), "{step}: left in tmp/: {left:?}");
    }
}
