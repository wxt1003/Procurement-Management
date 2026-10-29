/**
 * 客户端自动升级（2026-10-27）：主机把安装包发给局域网里的客户端。
 *
 * 流程：新版安装包通过微信发到主机 → 主机在「参数设置 → 版本升级」里导入（copy 到 userData/client-updates），
 * 比本机新就顺手静默安装、重启 → 客户端发现服务端版本和自己不一致，从 /api/client-update/download
 * 下载这份安装包，校验后静默安装、重启。
 *
 * 版本号从安装包的 Windows 版本资源（ProductVersion）里读，不看文件名：微信转发会改名（加「(1)」之类）。
 * 安装包是 NSIS，exe 头部未压缩，版本资源在前几百 KB 里。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const UPDATE_PRODUCT_NAME = 'AIO DataCenter'
/** 早期版本固定存成这个名字；installer.json 里没记 file 的按它找 */
const LEGACY_INSTALLER_FILE = 'installer.exe'
const META_FILE = 'installer.json'
/** 版本资源在 exe 头部，只读这么多 */
const VERSION_SCAN_BYTES = 4 * 1024 * 1024

export interface UpdatePackage {
  version: string
  /** 导入时的原文件名，只用来显示 */
  fileName: string
  /** 升级目录里实际存的文件名（每次导入都换新名字，见 importUpdatePackage） */
  file?: string
  size: number
  /** base64 */
  sha512: string
  importedAt: string
}

export interface InstallerInfo {
  productName: string
  version: string
}

/** 读 exe 版本资源里的一个字符串（UTF-16LE 的「键\0」后按 4 字节对齐是值） */
function readVersionString(buffer: Buffer, key: string): string {
  const needle = Buffer.from(`${key}\0`, 'utf16le')
  const start = buffer.indexOf(needle)
  if (start < 0) return ''
  let valueStart = start + needle.length
  while (valueStart % 4) valueStart += 1
  let end = valueStart
  while (end + 1 < buffer.length && buffer.readUInt16LE(end) !== 0) end += 2
  return buffer.toString('utf16le', valueStart, end).trim()
}

export function readInstallerInfo(filePath: string): InstallerInfo {
  const fd = fs.openSync(filePath, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(VERSION_SCAN_BYTES, fs.fstatSync(fd).size))
    fs.readSync(fd, buffer, 0, buffer.length, 0)
    if (buffer.length < 2 || buffer.toString('latin1', 0, 2) !== 'MZ') throw new Error('不是 Windows 安装程序（.exe）')
    return {
      productName: readVersionString(buffer, 'ProductName'),
      version: readVersionString(buffer, 'ProductVersion'),
    }
  } finally {
    fs.closeSync(fd)
  }
}

/** 是本软件的安装包才返回版本号，否则抛错（错误信息给用户看） */
export function assertInstaller(filePath: string): string {
  const info = readInstallerInfo(filePath)
  if (info.productName !== UPDATE_PRODUCT_NAME) {
    throw new Error(`这不是 ${UPDATE_PRODUCT_NAME} 的安装包${info.productName ? `（识别为「${info.productName}」）` : ''}`)
  }
  if (!/^\d+\.\d+\.\d+$/.test(info.version)) throw new Error('读不出安装包的版本号')
  return info.version
}

export function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512')
    fs.createReadStream(filePath)
      .on('data', chunk => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('base64')))
  })
}

/** 比较 x.y.z：a 新返回正数 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff) return diff
  }
  return 0
}

export function installerPath(updatesDir: string, pkg: UpdatePackage) {
  return path.join(updatesDir, path.basename(pkg.file || LEGACY_INSTALLER_FILE))
}

export function readUpdatePackage(updatesDir: string | undefined): UpdatePackage | null {
  if (!updatesDir) return null
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(updatesDir, META_FILE), 'utf8')) as UpdatePackage
    const stat = fs.statSync(installerPath(updatesDir, meta))
    if (!meta.version || stat.size !== meta.size) return null
    return meta
  } catch {
    return null
  }
}

/**
 * 把安装包复制进升级目录并记下版本、校验值。先写临时文件再改名，导入一半断掉不会留下坏包。
 * 每次导入都存成新文件名：旧安装包可能正被客户端下载、刚被主机拿去安装过或被杀毒软件扫着，
 * Windows 上不能改名覆盖被占用的文件（EPERM），以前重复导入就会报错。旧文件能删就删，删不掉下次再删。
 */
export async function importUpdatePackage(updatesDir: string, sourcePath: string): Promise<UpdatePackage> {
  const version = assertInstaller(sourcePath)
  fs.mkdirSync(updatesDir, { recursive: true })
  const file = `installer-${version}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.exe`
  const target = path.join(updatesDir, file)
  const temp = `${target}.importing`
  fs.copyFileSync(sourcePath, temp)
  const meta: UpdatePackage = {
    version,
    fileName: path.basename(sourcePath),
    file,
    size: fs.statSync(temp).size,
    sha512: await hashFile(temp),
    importedAt: new Date().toISOString(),
  }
  fs.renameSync(temp, target)
  // 新包落好了才换 installer.json；写一半断电也只是多一个没人用的文件
  const metaPath = path.join(updatesDir, META_FILE)
  fs.writeFileSync(`${metaPath}.tmp`, `${JSON.stringify(meta, null, 2)}
`, 'utf8')
  fs.renameSync(`${metaPath}.tmp`, metaPath)
  removeStaleInstallers(updatesDir, file)
  return meta
}

/** 删掉当前包以外的安装包和导入残留；被占用删不掉的跳过，下次导入再试 */
function removeStaleInstallers(updatesDir: string, keep: string) {
  for (const name of fs.readdirSync(updatesDir)) {
    if (name === keep || !/^installer.*.(exe|importing)$/i.test(name)) continue
    try {
      fs.rmSync(path.join(updatesDir, name), { force: true })
    } catch {
      // 正在被下载或安装，留着
    }
  }
}
