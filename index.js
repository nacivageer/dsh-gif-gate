/**
 * dsh-gif-gate — 看动图前的策略闸门。
 *
 * 在工具执行前检查策略读取状态，不依赖工作区规则或技能触发。
 *
 * 默认策略文档是包内自带的 strategy-template.md（一页检查单）；要换成自己的文档，
 * 用 DSH_GIF_STRATEGY 环境变量或配置 strategyPath 指过去。
 *
 * guardStatic（默认 false）：打开后拦截范围从「动图」扩到 png/jpg 等静态图，
 * 用于「认图也要先过策略」的场景（如识图库）。默认关闭，保持旧行为。
 *
 * 行为：本会话第一次（以及第二次）读动图被拒绝，拒绝理由里带策略文档的开头；
 * 模型用 read 读过策略文档后自动放行，本会话后续不再拦。最多拦两次，防死锁。
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, sep, parse } from 'node:path'

// Optional local list beside the strategy, not in an untrusted image directory.
function frameRoots(strategyPath) {
  const file = `${strategyPath}.frames.json`
  if (!existsSync(file)) return []
  try {
    return JSON.parse(readFileSync(file, 'utf8')).map(root => {
      if (!isAbsolute(root)) throw new Error('expected absolute directory')
      const dir = realpathSync.native(root)
      if (dir === parse(dir).root) throw new Error('volume root not allowed')
      return dir
    })
  } catch (error) {
    console.warn(`[gif-gate] ignoring ${file}: ${error.message}`)
    return []
  }
}

function isFrame(target, roots) {
  if (!roots.length || !target || !isAbsolute(target) || !/\.(png|jpe?g)$/i.test(target)) return false
  try {
    const path = realpathSync.native(target)
    return roots.some(root => {
      const rel = relative(root, path)
      return !isAbsolute(rel) && !rel.startsWith(`..${sep}`) && /\.(png|jpe?g)$/i.test(rel)
    })
  } catch {
    return false
  }
}
import { fileURLToPath } from 'node:url'

const DEFAULT_STRATEGY = fileURLToPath(
  new URL('./strategy-template.md', import.meta.url),
)
const ANIMATED = /\.(gif|webp)$/i
const DEFAULT_TOOLS = ['read_image', 'read_animation']
const MAX_DENIALS = 2
const SKELETON_LINES = 30

export const inject = ['tools']

export function apply(ctx, config = {}) {
  const strategyPath =
    process.env.DSH_GIF_STRATEGY || config.strategyPath || DEFAULT_STRATEGY
  const strategyName = strategyPath.split(/[\\/]/).pop()
  const guarded = new Set(config.tools || DEFAULT_TOOLS)
  // guardStatic: 默认关，只拦动图；打开后 png/jpg 等静态图也过闸。
  // 这是给「识图流程也要强制」的场用的，默认不变以免破坏现有用户。
  const guardStatic =
    config.guardStatic === true || process.env.DSH_GIF_GATE_STATIC === '1'
  const roots = guardStatic ? frameRoots(strategyPath) : []
  const sessions = new Map()

  if (!existsSync(strategyPath)) {
    // 路径配错时仍然 fail-open，但必须留下可见痕迹：否则装了等于没装。
    console.warn(
      `[gif-gate] strategy document not found: ${strategyPath} — gate stays inactive`,
    )
  }

  const stateOf = (id) => {
    let state = sessions.get(id)
    if (state === undefined) {
      state = { read: false, denied: 0 }
      sessions.set(id, state)
    }
    return state
  }

  const pathOf = (args) => {
    if (args === null || typeof args !== 'object') return undefined
    for (const key of ['file_path', 'path', 'input']) {
      const value = args[key]
      if (typeof value === 'string' && value.length > 0) return value
    }
    return undefined
  }

  const skeletonOf = () => {
    try {
      return readFileSync(strategyPath, 'utf8')
        .split(/\r?\n/)
        .slice(0, SKELETON_LINES)
        .join('\n')
        .trimEnd()
    } catch {
      return ''
    }
  }

  const reasonOf = (attempt, skeleton) =>
    [
      `[gif-gate] 这是本会话第 ${attempt} 次拦下读${guardStatic ? '图' : '动图'}。先过策略，再碰图。`,
      '',
      `策略文档：${strategyPath}`,
      '',
      skeleton === '' ? '（策略文档读取失败，请先 read 上面这个路径。）' : skeleton,
      '',
      `做法：用 read 工具读上面这个文件，然后重新调用原来的工具。读到这份策略后，本会话不再拦。`,
    ].join('\n')

  ctx.effect(() =>
    ctx.on('tools/pre-execute', async (exec, next) => {
      const target = pathOf(exec.arguments)
      const session = exec.agent?.id ?? 'anonymous'

      if (
        exec.name === 'read' &&
        typeof target === 'string' &&
        target.split(/[\\/]/).pop() === strategyName
      ) {
        stateOf(session).read = true
        return next()
      }

      if (!guarded.has(exec.name)) return next()
      if (exec.name === 'read_image' && isFrame(target, roots)) return next()
      // 动图模式按扩展名过滤；guardStatic 不看扩展名——被拦的是 read_image /
      // read_animation 这两个工具本身，任何图片格式（heic、apng、无后缀截图）都在范围内。
      if (!guardStatic && (typeof target !== 'string' || !ANIMATED.test(target))) return next()

      const state = stateOf(session)
      if (state.read) return next()
      if (!existsSync(strategyPath)) return next()
      if (state.denied >= MAX_DENIALS) return next()

      state.denied += 1
      return { kind: 'deny', reason: reasonOf(state.denied, skeletonOf()) }
    }),
  )
}
