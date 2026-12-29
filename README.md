# dsh-gif-gate

看动图前的策略闸门。Host-only，无 UI。

## 为什么

只看动图的第一帧容易漏掉关键变化。插件在读图工具执行前提示模型先读判读策略，不依赖特定工作区的规则或技能。

## 行为

- 监听 `tools/pre-execute`，只看 `read_image` / `read_animation`（可配）、只对 `.gif` / `.webp`
- 本会话未读策略时拒绝，拒绝理由里附策略文档前 30 行
- 用 `read` 读过策略文档后放行——状态按 **agent** 计，同一会话里的子代理各自过一次闸（见「限制」）
- 最多拦两次，之后放行 —— 防死锁，也防模型无视两次还卡住
- 默认策略文档是包内自带的 [`strategy-template.md`](strategy-template.md)（一页检查单），装上就能跑
- 策略文档不存在时放行，并在启动日志里 warning（fail-open，但不再静默）
- 启用 `guardStatic: true` 后按工具拦截，可覆盖扩展名为 `.png` 的 APNG 和无后缀截图。默认关闭。

### 可选：豁免已抽取的静态帧

启用 `guardStatic` 后，在策略文档路径后追加 `.frames.json`（如 `strategy.md.frames.json`），写入可信抽帧目录的 JSON 数组，例如 `["/data/frames"]`。使用已存在的绝对目录，不能是卷根目录。列表无效时不豁免。

只有 `read_image` 通过绝对路径读取、且解析后的真实路径仍在指定目录内的 PNG/JPG/JPEG 文件可跳过检查。插件不检查图片内容，勿将可能含 APNG 或不可信文件的目录加入名单。

## 安装

```sh
# 本地目录（未发布时）
dsh plugin --profile <profile> add link:/absolute/path/to/dsh-gif-gate

# GitHub（发布后）
dsh plugin --profile <profile> add github:nacivageer/dsh-gif-gate
```

没有 `dsh` CLI 时，用 Plugin Manager 的 `install_bundle` 指向本目录绝对路径。

## 用你自己的策略文档

自带的模板只是示例。复制 `strategy-template.md`，改成你的判读流程，然后二选一：

- 环境变量：`DSH_GIF_STRATEGY=<绝对路径>`
- profile 的 patch 行：`strategyPath: <绝对路径>`

路径指向任意 `.md`。插件靠**文件名**判断「模型读的是不是这份文档」，所以读一份同名文件也会放行；换了文件名就照新名字匹配。

开了 `guardStatic` 的话，这份文档就是所有识图动作的入口——把「先查什么库、什么条件下才开图、看完登记到哪」写在最前面，因为拦截提示只展开前 30 行。

## 配置

不声明 `Config`，用环境变量或 patch 行覆盖：

| 键 | 默认 |
|---|---|
| `strategyPath` / `DSH_GIF_STRATEGY` | 包内 `strategy-template.md` |
| `tools` | `['read_image', 'read_animation']` |
| `guardStatic` / `DSH_GIF_GATE_STATIC=1` | `false`（只拦动图） |

## 限制

- 只拦已知的看图工具；将来若换工具名需要同步改 `tools`
- 动图模式下只覆盖**按文件路径读** `.gif` / `.webp`。贴进聊天框的动图由 `dsh-read-animation` 在附件入库时解成胶片条，不经过 `read_image`，这里拦不到
- 抽帧目录豁免不适用于 `read_animation`，也不适用于 GIF 和 WebP。
- 拦截状态在内存，重启后重置；状态按 **agent** 计，不是按会话：主会话读过策略后放行，同一会话里新起的**子代理状态是空的**——它第一次读图会被拦一次，并自己读一遍策略。这是有意的（子代理有自己的上下文），但派子代理去读图时会计入这份成本
- 「读过」的判定是**调用过 `read` 且文件名匹配**，不是读完了：带 `offset` / `limit` 的部分读、以及读取失败（文件不存在或不可读）的调用，同样放行该 agent。判断发生在 `tools/pre-execute`（执行之前），那里只看得到参数，看不到读回来多少
- 拦的是"读动图"这个动作，不校验模型读完策略后是否真按策略做了

## English

A host-only gate for DeepSeek Harness: the first `read_image` / `read_animation` of a
`.gif` / `.webp` for an agent is denied once, with the opening lines of a strategy
document in the reason. After the model reads that document, that agent is released (gate
state is per agent — a subagent starts unread); "reads" means the `read` tool was called on
that file name, not that the file was read whole — a partial read with `offset` / `limit`,
or a read that fails, releases it too. Two denials at most, then it fails open.

It ships a one-page `strategy-template.md` so it works out of the box; point it at your
own document with `DSH_GIF_STRATEGY` or `strategyPath`. It only covers reads by file
path; GIFs pasted into the composer are decoded by `dsh-read-animation` before any tool
runs and are out of scope.

With `guardStatic: true` (off by default), the gate also covers APNG and extensionless images.
To exempt extracted frames, put a JSON array of absolute, trusted directory paths in
`<strategyPath>.frames.json`. Only `read_image` calls with absolute PNG/JPEG paths that
resolve inside these directories are exempt. Keep APNG out of them: content is not inspected.

Gate state is per **agent**, not per session: a subagent starts unread, is denied once on its
own first image read, and reads the document itself. That is deliberate — a subagent has its
own context — but it is a cost to expect when delegating image work.

## License

[MIT](LICENSE) © 2026 72NG
