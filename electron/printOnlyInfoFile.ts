import fs from 'node:fs'
import path from 'node:path'
import type { PrintOnlyInfo, PrintOnlyInfoFile } from './remoteConfigContract'

const FILE_NAME = 'print-only-info.txt'
function normalizeInfo(value: unknown): PrintOnlyInfo {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('打印信息应为 JSON 对象')
  const raw = value as Record<string, unknown>
  const text = (key: string) => {
    if (raw[key] === undefined) return ''
    if (typeof raw[key] !== 'string' || raw[key].length > 2000) throw new Error(`打印信息字段 ${key} 格式不正确`)
    return raw[key].trim()
  }
  // Explicit whitelist: never persist document, customer or goods data passed by a renderer.
  return { company: text('company'), contact: text('contact'), companyAddress: text('companyAddress') }
}

/** Runtime directory is chosen by the main process, never by renderer input. */
export function readPrintOnlyInfoFile(runtimeDir: string): PrintOnlyInfoFile {
  const configPath = path.join(runtimeDir, FILE_NAME)
  try {
    const raw = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '')
    return { configPath, info: normalizeInfo(JSON.parse(raw)) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { configPath, info: normalizeInfo({}) }
    throw new Error(`无法读取打印信息文件 ${configPath}：${error instanceof Error ? error.message : String(error)}`)
  }
}

export function savePrintOnlyInfoFile(runtimeDir: string, value: unknown): PrintOnlyInfoFile {
  const configPath = path.join(runtimeDir, FILE_NAME)
  const info = normalizeInfo(value)
  const temporaryPath = `${configPath}.${process.pid}.tmp`
  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(info, null, 2)}\n`, 'utf8')
    fs.renameSync(temporaryPath, configPath)
    return { configPath, info }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    const reason = code === 'EACCES' || code === 'EPERM' ? '安装目录没有写入权限' : error instanceof Error ? error.message : String(error)
    throw new Error(`无法保存打印信息文件 ${configPath}：${reason}`)
  } finally {
    try { fs.unlinkSync(temporaryPath) } catch { /* The rename already removed it, or writing failed. */ }
  }
}
