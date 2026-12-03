//! Every sentence of `STORAGE.md` (contract version 1), in its order, with the id the checks are
//! keyed by. A table cell counts as a sentence; the object-store column is not behaviour and is
//! left out. A sentence no outside check can decide carries the reason instead of checks.

pub struct Sentence {
    pub id: &'static str,
    /// The sentence as `STORAGE.md` writes it; a table row's cells are joined with ` | `.
    pub text: &'static str,
    /// Why no check run against the executable can decide it; `None` when checks decide it.
    pub not_checkable: Option<&'static str>,
}

const fn checked(id: &'static str, text: &'static str) -> Sentence {
    Sentence {
        id,
        text,
        not_checkable: None,
    }
}

const fn outside(id: &'static str, text: &'static str, why: &'static str) -> Sentence {
    Sentence {
        id,
        text,
        not_checkable: Some(why),
    }
}

const KERNEL: &str = "a duty or a choice of the kernel, which this suite does not run";
const COST: &str = "a bound on cost, not on an answer; the benchmark (core/bench) times it";

pub const SENTENCES: &[Sentence] = &[
    // Preamble
    outside(
        "0.1",
        "领域建在它上面；它的每个操作都是领域需要问的一个问题。",
        "says why the operations exist, not what a provider answers",
    ),
    outside(
        "0.2",
        "它归领域所有，不归哪个实现所有。",
        "says who owns the contract, not what a provider answers",
    ),
    outside(
        "0.3",
        "今天的实现只有一个：本机文件夹，`pneuma-base-core`（Rust）。",
        "a fact about this repository, not about a provider's answers",
    ),
    outside(
        "0.4",
        "一个实现叫一个**存储提供者**：任何讲这份契约的可执行程序都是。",
        "a definition; this suite is how a program shows that it speaks the contract",
    ),
    checked(
        "0.5",
        "库的地址有写法，每种写法由装在这台机器上的一个提供者来答。",
    ),
    outside(
        "0.6",
        "这份文件是内核与存储之间唯一的契约。",
        "about what the kernel may rely on, not what a provider answers",
    ),
    checked("0.7", "它带版本（现在是 1）。"),
    checked(
        "0.8",
        "实现以一个命令行程序的形式提供：每个操作是一条读写 JSON 的子命令，同一批操作也可以经一个常驻进程按行收发（`serve`）。",
    ),
    outside(
        "0.9",
        "实现的测试只驱动这个程序，按这份文件逐句核对。",
        "describes this suite itself, which drives only the program",
    ),
    // 1. Words
    checked(
        "1.storage",
        "存储 | 一个库所在的地方。分两半：放东西的地方，放记录的地方；根上还有一份库的声明",
    ),
    checked(
        "1.place",
        "位置 | 放东西的地方里的一个点，用 `/` 分隔的相对路径写，不以 `/` 开头，不含 `.` 和 `..` 段",
    ),
    checked(
        "1.kind",
        "种类 | `file`、`dir`、`other`（链接、设备等，库不把它们当东西）、`none`（没有）",
    ),
    checked("1.level", "一层 | 一个 `dir` 位置直接含有的那些位置"),
    checked(
        "1.token",
        "状态令牌 | 存储对一个位置当前状态的不透明标记。内核只保存它、交回来比较，不解读。",
    ),
    checked(
        "1.deep-token",
        "目录另有深令牌：它按内容规则算进的全部文件的状态合成的一个令牌，深看时给",
    ),
    checked(
        "1.facet",
        "面 | 关于一个位置的一组元数据，来自一个了解它的来源。一个位置上可以有多个",
    ),
    checked(
        "1.content",
        "内容 | 一个 `file` 的字节；它的指纹是这些字节的 SHA-256",
    ),
    checked("1.cursor", "游标 | 存储对「到此为止的变化」的不透明标记"),
    checked(
        "1.record-place",
        "记录处 | 放记录的地方里的一个命名空间。名字由内核给，存储不知道它属于谁",
    ),
    checked(
        "1.fact",
        "事实 | 记录处里只追加的一条记录，一段 JSON，带存储给的次序",
    ),
    checked(
        "1.row",
        "行 | 记录处里可覆盖、可查询的一条数据，由记录处的主人从事实得出",
    ),
    checked(
        "1.noise",
        "噪音 | 存储不报告、不进入的位置，按库根上声明的名字和路径判",
    ),
    // 2. Rules
    outside(
        "2.0",
        "任何实现都要守。",
        "introduces the rules below, each checked on its own",
    ),
    checked("2.1", "**不下探。** 列出只列一层。"),
    checked(
        "2.2",
        "**有界。** 每个会列出或计数的操作都有上限；到上限就停，答「至少」。",
    ),
    checked("2.3", "**变化靠游标。** 没有哪个操作靠遍历去发现变化。"),
    checked(
        "2.4",
        "**内容只在被要求时读。** 只有 `content`、`read`、`write` 读写字节；",
    ),
    checked("2.4.deep", "深看的 `look` 只读内容规则说的忽略文件。"),
    checked(
        "2.5",
        "**写带预期。** 预期不成立时不改任何东西，答 `refused` 和现状。",
    ),
    checked(
        "2.6",
        "**读带令牌。** `read` 和 `content` 的答复带所读那一版的令牌。",
    ),
    checked(
        "2.7",
        "**噪音不报、不进。** 对噪音位置的任何操作答 `noise`。",
    ),
    checked(
        "2.8",
        "**缓存可删。** 实现可以有缓存；删掉后答复不变，只变慢。",
    ),
    checked(
        "2.9.1",
        "**并发与中断。** 多个进程同时操作不损坏任何东西、不死锁；",
    ),
    checked("2.9.2", "一次写要么完成，要么等于没发生。"),
    checked(
        "2.10",
        "**答复是数据。** 每个答复是 JSON，失败也是，带固定的 `reason`；没有给人看的句子。",
    ),
    // 3. A place's description
    checked("3.1", "`glance` 和 `overview` 里的每个条目都是这个形状："),
    checked("3.2", "中性的部分是 `kind`、`token`、`size`、`modified`。"),
    outside("3.3", "内核的逻辑只许依赖这些。", KERNEL),
    checked(
        "3.4",
        "`dir` 的 `size` 是它这一层的条目数，存储便宜地给得出时才有，否则是 `null`；要确切的数就做一次 `overview`。",
    ),
    checked("3.5", "`facets` 是可有可无的。"),
    checked("3.6", "每个面有自己的名字和字段，在第 7 节列出；"),
    outside(
        "3.7",
        "不认识的面原样传递。",
        "a duty of the kernel, which receives the facets",
    ),
    checked("3.8.1", "取面守同样的规则：不下探、有界、"),
    checked("3.8.2", "不为了看一眼而走网络、不触发占位文件的下载。"),
    checked("3.9", "代价更高的面要按名字单独要；"),
    checked(
        "3.9.2",
        "一个面里不是谁都要的字段也可以按名字单独要，写成 `<面>.<字段>`。",
    ),
    outside(
        "3.10",
        "**令牌是组合键。** 实现把各来源给的分量拼成令牌。",
        "the token is opaque to its caller: how a provider composes it is not visible from outside",
    ),
    checked("3.11", "比较由实现做，规则固定："),
    checked("3.12", "双方都有的分量里任何一个不同，就是变了。"),
    outside(
        "3.13",
        "一方没有的分量不参与比较。",
        "needs a token with a component taken away or added, which means taking the opaque token apart",
    ),
    outside(
        "3.14",
        "标明「标识内容」的分量相同，则内容相同；`content` 可以直接据此回答，不读字节。",
        "which component identifies content is not visible from outside, and answering without reading bytes is a permission, not a duty",
    ),
    // 4. The content half: the table
    checked("4.glance.input", "位置的列表"),
    checked("4.glance.answer", "每个位置一个描述；没有的是 `kind: none`"),
    outside("4.glance.cost", "位置的个数", COST),
    checked(
        "4.overview.input",
        "位置、`limit`（默认 200）、`after`（续页）",
    ),
    checked(
        "4.overview.answer",
        "`entries`、`more`（`at_least` 和续页用的 `after`）、`total`（实现能便宜地给出时）",
    ),
    outside("4.overview.cost", "`limit`", COST),
    checked("4.probe.input", "位置、`budget`（默认 500）"),
    checked(
        "4.probe.answer",
        "在预算内数到的文件数、目录数、字节数，`exceeded`，顶层发现的标记名",
    ),
    outside("4.probe.cost", "`budget`", COST),
    checked(
        "4.look.input",
        "「位置、预期」的列表，预期是一个令牌或 `empty`；或者一个记录处里的一张表和放着令牌的那个可查的字段，行的键就是位置，带 `limit`（默认 10000）和 `after`（续页）。",
    ),
    checked(
        "4.look.deep.input",
        "可带 `deep`（内容规则和文件数上限，默认 5000）：其中的目录深看",
    ),
    checked(
        "4.look.answer",
        "每个位置：`same`、`changed`（带新描述）、`gone`；从表里取预期时只列出不同的，另答这一页比过的个数和续页用的 `after`。",
    ),
    checked(
        "4.look.deep.answer",
        "深看的目录在 `changed` 里另带它此刻的深令牌；",
    ),
    checked(
        "4.look.deep.too-many",
        "算进的文件超过上限的答在 `failed` 里，`too_many` 带至少的个数",
    ),
    outside(
        "4.look.cost",
        "位置的个数，深看的目录另加它算进的文件数（至多上限）；从表里取预期时是 `limit`",
        COST,
    ),
    checked("4.changed.input", "游标（没有则只取当前游标）、时间预算"),
    checked(
        "4.changed.answer",
        "`places`（位置，粒度可以是它所在的目录）和新游标；或 `cannot_say`（这段时间的日志不可靠，或在预算内答不出）和新游标",
    ),
    outside("4.changed.cost", "变化的个数", COST),
    checked(
        "4.content.input",
        "位置；目录另带内容规则和文件数上限，要清单时带 `manifest`（`limit`、`after`）",
    ),
    checked("4.content.file", "文件：指纹、令牌、大小。"),
    checked("4.content.dir", "目录：清单的指纹、文件数、令牌；"),
    checked(
        "4.content.manifest",
        "带 `manifest` 时另答它算出的清单的一页：内容规则算进的每个文件的相对路径、指纹和大小，按路径的字节序，和续页用的 `after`；",
    ),
    checked("4.content.too-many", "超过上限答 `too_many` 和至少的个数。"),
    checked("4.content.progress", "过程中发进度"),
    outside("4.content.cost", "内容的大小；有标识内容的分量时为零", COST),
    checked("4.read.input", "位置、可选的范围"),
    checked("4.read.bytes", "字节和令牌；"),
    checked(
        "4.read.elsewhere",
        "内容不在本机时先答 `elsewhere` 和大小，带 `fetch: true` 再要才取",
    ),
    outside("4.read.cost", "所读的大小", COST),
    checked(
        "4.write.input",
        "位置、来源（库外的路径、标准输入、请求里带的字节，或库内的一个位置：那就是复制）、预期（`empty` 或一个令牌）、来源是目录时的内容规则",
    ),
    checked(
        "4.write.answer",
        "新描述和指纹（同一趟算出）；预期不成立答 `refused` 和现状",
    ),
    outside("4.write.cost", "内容的大小", COST),
    checked("4.move.input", "两个位置、对两头的预期"),
    checked("4.move.answer", "新描述；不成立答 `refused` 和现状"),
    outside(
        "4.move.cost",
        "常数（同一存储内能原子改名时）；否则随大小",
        COST,
    ),
    checked("4.remove.input", "位置、预期的令牌"),
    checked("4.remove.answer", "`removed`；不成立答 `refused`"),
    outside("4.remove.cost", "常数；目录按其大小，", COST),
    checked("4.remove.progress", "发进度"),
    // 4. Notes
    checked(
        "4.s1",
        "`overview` 的条目按名字的字节序排序，目录和文件混排；目录可以按名字后加 `/` 参与比较（对象存储的键序就是这样）。",
    ),
    checked(
        "4.s2",
        "`after` 是上一页答复给出的 `more.after`，调用方原样交回，不解读。",
    ),
    checked(
        "4.s3",
        "噪音条目不出现，但答复里给出被略去的噪音名字的列表（只是名字，不进去）。",
    ),
    checked(
        "4.s4",
        "`probe` 发现的标记是顶层几个众所周知的文件名（`package.json`、`.git`、`pyproject.toml`、`Cargo.toml`、`go.mod` 等），由实现列出；",
    ),
    outside("4.s5", "内核据此判断它像不像一个项目。", KERNEL),
    checked(
        "4.look.empty",
        "`look` 的预期是 `empty` 时，那里还是什么都没有就是 `same`，有了东西就是 `changed`。",
    ),
    checked(
        "4.look.dir",
        "拿一个目录的令牌比，问的是它自己的这一层变了没有：这一层多了、少了或改了名的条目，令牌就变；它里面的文件改了内容不算，也不往下走。",
    ),
    checked(
        "4.deep.1",
        "带 `deep` 的 `look` 里，是目录的位置深看：存储照调用方给的内容规则走遍这个目录，取每个算进的文件的状态（令牌的那些分量），不读内容，由这些文件的相对路径和状态算出一个令牌代表整个目录，叫深令牌。",
    ),
    checked(
        "4.deep.2",
        "算进的文件多了、少了、改了名或任何一个的状态变了，深令牌就变；",
    ),
    checked(
        "4.deep.3",
        "规则不算的（噪音、忽略文件排除的、链接、空目录）变了不算。",
    ),
    checked("4.deep.4", "是文件的位置照常比。"),
    checked(
        "4.deep.5",
        "深令牌只和深令牌比：预期不是一次深看给出的令牌（比如目录自己的令牌）就是 `changed`。",
    ),
    checked(
        "4.deep.6",
        "算进的文件超过上限就停下，这个位置答在 `failed` 里，`too_many` 带至少的个数。",
    ),
    checked("4.deep.7", "深看不触发占位文件的下载；"),
    checked(
        "4.deep.8",
        "有文件的状态担保不了（第 7 节）的深令牌，和任何预期比都是 `changed`。",
    ),
    checked(
        "4.look.rows.1",
        "`look` 从表里取预期时，按键的字节序比 `after` 之后的至多 `limit` 行；",
    ),
    checked("4.look.rows.2", "存储只读这些行，不改它们。"),
    checked(
        "4.look.rows.3",
        "字段的值是一个令牌或 `empty`，和列表里的预期一样；",
    ),
    checked(
        "4.look.rows.4",
        "行里没有这个字段，就是没有预期：那里有东西答 `changed`，没有答 `gone`。",
    ),
    checked(
        "4.look.rows.5",
        "键不是一个位置的行，答在 `failed` 里，带 `bad_request`。",
    ),
    checked(
        "4.manifest.pages",
        "`content` 的清单每一页都按当时的内容算，答复带那时整份内容的指纹；几页之间内容变了，指纹就不同。",
    ),
    checked("4.s6", "`changed` 的粒度由存储定。"),
    outside(
        "4.s7",
        "答的是目录时，内核对那个目录做一次 `overview` 或对其中登记过的位置做 `look`，不往下走。",
        KERNEL,
    ),
    checked(
        "4.budget",
        "`changed` 带一个时间预算：在预算内答得出就答，答不出就立刻答 `cannot_say`，不先试到预算用完。",
    ),
    checked(
        "4.heard.1",
        "提供者可以用一个活着的订阅者记下的东西答任何进程的 `changed`（第 6 节 `subscribe`）；",
    ),
    outside("4.heard.2", "这样答的代价只跟变了的东西走，", COST),
    checked("4.heard.3", "答复和回放得出的一样。"),
    checked(
        "4.s8",
        "内容规则：除去噪音名字，以及目录自带的忽略文件（`.gitignore`）排除的。",
    ),
    checked("4.s9", "规则由调用方作为参数给出，存储照做，不自己决定。"),
    outside(
        "4.s10",
        "有名字的全量动作在存储里就是对一组位置依次 `content`；",
        KERNEL,
    ),
    checked("4.s11", "存储不提供「对整个库做什么」的操作。"),
    checked(
        "4.s12",
        "放东西的操作（`glance`、`overview`、`look`、`content`、`read`、`write`、`move`、`remove`）都可以带一个记录处的名字，这时位置指的是这个记录处自己的地方里的点，不是放东西的地方里的。",
    ),
    checked(
        "4.s13",
        "记录处自己的地方里没有噪音，`hold` 管不到，`changed` 从不报告；",
    ),
    checked("4.s14", "记录处放事实的那一处不在其中，答 `outside`。"),
    checked(
        "4.s15",
        "还没写过的记录处自己的地方，读起来根上是一个空目录、下面什么都没有；第一次写就建立它。",
    ),
    checked("4.s16", "带记录处的 `move` 只在这一处里面移动。"),
    checked(
        "4.s17",
        "`write` 的来源是库内的位置时，它可以在放东西的地方，也可以在任一记录处自己的地方，所以两边可以互相复制；",
    ),
    checked("4.s18", "目录照内容规则复制，指纹在同一趟算出。"),
    checked(
        "4.s19",
        "来源和目标在同一处、一个在另一个之下，答 `bad_request`；",
    ),
    checked(
        "4.s20",
        "来源没有、是噪音、在库外或读不了，答相应的失败并带 `side: from`。",
    ),
    checked("4.s21", "请求里带的字节至多 16 MiB，多了答 `bad_request`；"),
    checked("4.s22", "指纹、预期和原子性和别的来源一样。"),
    checked(
        "4.keep.1",
        "目录写到一个目录上时，只换掉内容规则算进的部分：旧目录里规则不算的（噪音、忽略文件排除的、链接、调用方给的名字）留在新目录里同一个相对路径上，被排除的子目录整个留下，",
    ),
    outside("4.keep.2", "代价不随它的大小；", COST),
    checked("4.keep.3", "旧目录里算进、新目录里没有的文件就没有了。"),
    checked(
        "4.keep.4",
        "要留下的东西在新目录里同一路径上已有东西，或新目录的规则会把它算进（比如新的忽略文件不再排除它），这次写什么都不改，答 `kept_out`，带至多 20 个这样的相对路径（`paths`）和它们的个数（`at_least`）。",
    ),
    checked(
        "4.keep.5",
        "这样的写在中断之后由下一次写、移动或删除补完或退回：之后看到的是旧目录连同它规则不算的东西，或新目录连同这些东西。",
    ),
    // 5. The record half: the table
    checked(
        "5.facts.append.input",
        "记录处的名字、一条或多条事实（JSON）",
    ),
    checked("5.facts.append.answer", "每条事实得到的次序标记"),
    outside("5.facts.append.cost", "条数", COST),
    checked("5.facts.since.input", "记录处、游标、`limit`"),
    checked(
        "5.facts.since.answer",
        "事实（按次序）和新游标；没有游标时还可带 `files`：事实文件的个数",
    ),
    checked("5.facts.since.cost", "新事实的条数，与已有总数无关"),
    checked(
        "5.facts.carry.question",
        "把别处写下的这个事实文件原样放进来",
    ),
    checked(
        "5.facts.carry.input",
        "记录处、事实文件的名字（`<日期>/<名字>.jsonl`）、来源（库外的一个文件）",
    ),
    checked("5.facts.carry.answer", "`carried`：放进来了没有"),
    outside("5.facts.carry.cost", "文件的大小", COST),
    checked("5.rows.put.input", "记录处、表名、行（键、可查的字段、值）"),
    checked("5.rows.put.answer", "完成"),
    outside("5.rows.put.cost", "行数", COST),
    checked("5.rows.get.input", "记录处、表名、键的列表"),
    checked("5.rows.get.answer", "行"),
    outside("5.rows.get.cost", "键的个数", COST),
    checked("5.rows.under.input", "记录处、表名、前缀、`limit`、`after`"),
    checked("5.rows.under.answer", "一页行，和 `more`"),
    outside("5.rows.under.cost", "`limit`", COST),
    checked(
        "5.rows.where.input",
        "记录处、表名、字段、值、`limit`、`after`，可只要个数",
    ),
    checked("5.rows.where.answer", "一页行或个数"),
    outside("5.rows.where.cost", "`limit`", COST),
    checked("5.rows.reset.question", "清空这个记录处的行和它的事实游标"),
    checked("5.rows.reset.answer", "完成"),
    outside("5.rows.reset.cost", "常数", COST),
    // 5. Notes
    checked(
        "5.s1",
        "事实是本体：只追加，随库同步，多个写入者同时写不冲突（各写各的文件）。",
    ),
    checked(
        "5.s2",
        "`facts.since` 的代价不能随已有事实的总数增长，所以事实文件按日期分目录存放；旧版式（不分日期：按场景分的目录，或直接放在事实目录下的文件）仍然读。",
    ),
    checked(
        "5.carry.1",
        "`facts.carry` 让一个在别处写下的事实文件按字节进来，不经解读。",
    ),
    checked(
        "5.carry.2",
        "这个名字的文件已经在时什么都不改，答 `carried: false`，所以带两次和带一次一样；",
    ),
    checked("5.carry.3", "它从不改写、挪动或删除已有的事实文件。"),
    checked(
        "5.carry.4",
        "进来的文件和别的事实文件一样读：读者的游标之后，它按到达的先后给出。",
    ),
    checked("5.carry.5", "名字不合这个写法答 `bad_request`；"),
    checked(
        "5.carry.6",
        "来源没有或不是文件，答相应的失败并带 `side: from`；来源在库里答 `bad_request`。",
    ),
    checked("5.s3", "行是缓存：不同步，可以整个删掉。"),
    outside(
        "5.s4",
        "记录处的主人的做法固定是「读游标之后的事实，折进行里，存下新游标」。",
        KERNEL,
    ),
    checked("5.s5", "游标和行在同一次提交里更新。"),
    checked(
        "5.s6",
        "可查的字段在 `rows.put` 时随行给出，每张表最多 4 个，值是字符串。",
    ),
    outside(
        "5.s7",
        "存储不理解它们。",
        "what the storage understands is internal; how the fields behave outside is checked under 5.s6",
    ),
    checked(
        "5.s7.look",
        "`look` 从表里取预期时，调用方说哪一个字段放着令牌。",
    ),
    checked("5.s8", "不提供任意查询。"),
    outside("5.s9", "需要别的问法，就多维护一张表。", KERNEL),
    checked(
        "5.s10",
        "记录处也能放东西：放东西的操作带上它的名字，就作用在它自己的地方（第 4 节）。",
    ),
    checked(
        "5.s12",
        "记录处的名字不能和存储自己在放记录的地方里占用的名字相同，用了，任何操作都答 `bad_request`。",
    ),
    // 6. Other operations
    checked(
        "6.init.1",
        "`init` | 在一个位置上建立库的记录区和缓存区，写下默认的噪音名单。",
    ),
    checked("6.init.2", "已是库则什么都不改"),
    checked(
        "6.describe.1",
        "`describe` | 这个提供者是什么：名字、版本、契约版本、它答哪种写法的地址、能不能给出可靠的游标、能给哪些面。",
    ),
    outside("6.describe.2", "内核靠它决定用不用这个提供者", KERNEL),
    checked(
        "6.declaration.1",
        "`declaration.read`、`declaration.write` | 读和写库根上的声明：一个 JSON 对象，存储整份保存、整份交回，不解读。",
    ),
    checked(
        "6.declaration.2",
        "读答声明和它的令牌，还没有声明时两者都是 `null`，什么都不建立；",
    ),
    checked(
        "6.declaration.3",
        "写带预期（`empty` 或一个令牌），在锁下按 `look` 的规则比较，不成立时不改任何东西，答 `refused` 和现在的令牌（没有则 `null`）。",
    ),
    checked(
        "6.declaration.4",
        "噪音名单是声明里单独的一份，由下一行的操作管",
    ),
    checked(
        "6.noise",
        "`noise.list`、`noise.add`、`noise.remove` | 读和改库根上声明的噪音名字与路径",
    ),
    checked(
        "6.hold.1",
        "`hold`、`release` | 声明「这个位置正在被写入，记录随后就到」，带存活时间；",
    ),
    checked(
        "6.hold.4",
        "一次 `hold` 可以覆盖几个位置，得到一个标记：其中任何一个被别的 `hold` 挡住（同一处、在上或在下）就答 `held`；带着这个标记的写、移动、删除在其中每个位置上都通过；",
    ),
    checked(
        "6.hold.2",
        "`look` 和 `overview` 把被声明的位置标成 `held`。",
    ),
    outside(
        "6.hold.3",
        "给内核在「东西已放好、事实还没写」之间用",
        KERNEL,
    ),
    checked(
        "6.serve.1",
        "`serve` | 常驻模式：每行一个带 `id` 的请求，答复带同一个 `id`；",
    ),
    checked("6.serve.2", "长操作先发若干条进度再发结果；"),
    checked("6.serve.3", "可按 `id` 取消"),
    checked(
        "6.subscribe.1",
        "`subscribe` | 只在 `serve` 里：订阅库的变化，直到取消。每听到一批，按 `changed` 答复的形状发一条进度",
    ),
    checked(
        "6.subscribe.2",
        "`subscribe` 开始时从一个游标回放一次，补上没人在听的那一段，之后是实时的。",
    ),
    checked(
        "6.subscribe.3",
        "订阅者把听到的记进缓存区里一份有界的小日志：不同步，可以删；",
    ),
    checked(
        "6.subscribe.4",
        "装不下时最老的先走，游标比走掉的还老的读者得到 `cannot_say`。",
    ),
    checked(
        "6.subscribe.5",
        "日志带心跳，读者据此分清活着的订阅者和已经停了的：订阅者无声无息地停了，下一个读者就不再从它的日志答。",
    ),
    checked(
        "6.subscribe.6",
        "同一个库可以有几个订阅者，日志不会因此坏掉。",
    ),
    checked(
        "6.subscribe.7",
        "提供者给不出可靠的游标时，`subscribe` 立刻答 `cannot_say`。",
    ),
    outside(
        "6.subscribe.8",
        "在对象存储上，订阅就是消费变更通知（例如用 SQS 长轮询）；小日志和心跳是缓存区里的对象。",
        "says how an object store would do it, not what this provider answers",
    ),
    outside(
        "6.subscribe.9",
        "没有跨机器的锁：几个订阅者用带条件的写争同一份租约，拿到的那个写日志，读者只凭心跳的时刻判断它是否活着。",
        "says how an object store would do it, not what this provider answers",
    ),
    // 7. The local folder's facets and token
    checked("7.fs", "`fs` | `inode`、`device`、`created`、`mode` | 总有"),
    checked(
        "7.fs.path",
        "按名字要了 `fs.path` 时另有 `path`：这台机器上它的绝对路径",
    ),
    checked(
        "7.macos",
        "`macos` | `where_from`（下载来源的地址）、`quarantine`（由哪个程序带进来）、`tags` | macOS 上，位置带有这些属性时",
    ),
    checked(
        "7.placeholder",
        "`placeholder` | `provider`（能认出时）、`size_elsewhere` | 同步服务只在本机留了占位、内容不在本机时",
    ),
    outside(
        "7.fs.path.who",
        "`fs.path` 给要把文件交给这台机器上别的程序的调用方（Mac 应用的快速查看、打开、缩略图）。",
        "says who asks for it and why, not what a provider answers",
    ),
    outside(
        "7.fs.path.elsewhere",
        "只有本机有文件的存储给得出它；没有本机文件的存储不给，调用方先用 `read` 把内容取到一个临时文件。",
        "a store without local files gives no `fs` facet to ask a field of, and what the caller does then is the caller's",
    ),
    checked(
        "7.token.1",
        "令牌的分量：`size`、`modified`、`changed`、`inode`。",
    ),
    outside(
        "7.token.2",
        "本机实现没有标识内容的分量；",
        "which components a token has is not visible from outside: the token is opaque",
    ),
    checked(
        "7.racy",
        "一个位置在写入后的极短时间内被再次修改时，实现按不可信处理，下一次比较时读内容确认。",
    ),
    // 8. Failures
    checked(
        "8.1",
        "每个失败的答复是 `{ \"outcome\": \"failed\" | \"refused\", \"reason\": \"…\", … }`。",
    ),
    checked("8.2", "`reason` 的取值固定："),
    checked("8.no_such_place", "`no_such_place`"),
    checked("8.not_a_dir", "`not_a_dir`"),
    checked("8.not_a_file", "`not_a_file`"),
    checked("8.noise", "`noise`"),
    checked("8.outside", "`outside`（位置指到了库外）"),
    checked("8.refused", "`refused`（预期不成立，带 `actual`）"),
    checked("8.too_many", "`too_many`（带 `at_least`）"),
    checked("8.elsewhere", "`elsewhere`（内容不在本机，带大小）"),
    checked("8.held", "`held`（位置正被别人写入）"),
    checked(
        "8.cannot_say",
        "`cannot_say`（只用于 `changed` 和 `subscribe`）",
    ),
    checked(
        "8.unreadable",
        "`unreadable`（存储读不了它，带系统给的原因）",
    ),
    checked("8.bad_request", "`bad_request`"),
    checked("8.cancelled", "`cancelled`"),
    outside(
        "8.busy",
        "`busy`",
        "a provider is busy only under contention inside it (its own locks and waits); no outside action can force that without knowing them",
    ),
    checked(
        "8.kept_out",
        "`kept_out`（目录写到目录上时，规则不算的东西留不下）",
    ),
    // 9. What the abstraction does not know
    outside(
        "9.1",
        "行动者、授权、场景、来历、依据、归档、条目、插件、动词。",
        "names what the abstraction does not know; there is no answer to check",
    ),
    outside(
        "9.2",
        "它也不知道哪个目录是「展开的」：那由内核从自己的记录推出，再决定去问哪些位置。",
        KERNEL,
    ),
];
