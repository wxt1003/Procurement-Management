import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import { startApiServer, type ApiServerHandle } from './server'
import { assertInstaller, compareVersions, importUpdatePackage, installerPath, readUpdatePackage, type UpdatePackage } from './clientUpdate'

/** 拼一个只有版本资源字符串的假 exe：「键\0」（UTF-16LE）后按 4 字节对齐放值 */
function fakeInstaller(productName: string, version: string) {
  const parts: Buffer[] = [Buffer.from('MZ', 'latin1'), Buffer.alloc(62)]
  let length = 64
  for (const [key, value] of [['ProductName', productName], ['ProductVersion', version]]) {
    const keyBuf = Buffer.from(`${key}\0`, 'utf16le')
    parts.push(keyBuf)
    length += keyBuf.length
    const pad = (4 - (length % 4)) % 4
    parts.push(Buffer.alloc(pad))
    length += pad
    const valueBuf = Buffer.from(`${value}\0`, 'utf16le')
    parts.push(valueBuf)
    length += valueBuf.length
  }
  parts.push(crypto.randomBytes(4096))
  return Buffer.concat(parts)
}

async function main() {
  console.log('--- 运行客户端自动升级测试 ---')
  fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'client-update-test-'))
  const updatesDir = path.join(tempDir, 'client-updates')
  let server: ApiServerHandle | null = null

  try {
    assert.ok(compareVersions('0.4.21', '0.4.20') > 0)
    assert.ok(compareVersions('0.10.0', '0.9.9') > 0)
    assert.equal(compareVersions('1.2.3', '1.2.3'), 0)

    // 不是本软件的安装包、不是 exe：拒绝
    const otherExe = path.join(tempDir, 'other.exe')
    fs.writeFileSync(otherExe, fakeInstaller('Other App', '1.0.0'))
    assert.throws(() => assertInstaller(otherExe), /不是 AIO DataCenter 的安装包/)
    const textFile = path.join(tempDir, 'note.exe')
    fs.writeFileSync(textFile, 'hello')
    assert.throws(() => assertInstaller(textFile), /不是 Windows 安装程序/)

    server = await startApiServer({ dbPath: path.join(tempDir, 'update.db'), host: '127.0.0.1', port: 0, updatesDir })
    const baseUrl = server.baseUrl

    // 没导入：不需要登录就能查，package 为空，下载 404
    let info = await (await fetch(`${baseUrl}/api/client-update`)).json() as any
    assert.equal(info.ok, true)
    assert.equal(info.data.serverVersion, packageJson.version)
    assert.equal(info.data.package, null)
    assert.equal((await fetch(`${baseUrl}/api/client-update/download`)).status, 404)

    // 导入（文件名被微信改过也照样从版本资源读出版本）
    const bytes = fakeInstaller('AIO DataCenter', packageJson.version)
    const source = path.join(tempDir, 'AIO DataCenter-Windows-Setup(1).exe')
    fs.writeFileSync(source, bytes)
    const pkg = await importUpdatePackage(updatesDir, source)
    assert.equal(pkg.version, packageJson.version)
    assert.equal(pkg.size, bytes.length)
    assert.equal(pkg.sha512, crypto.createHash('sha512').update(bytes).digest('base64'))
    assert.deepEqual(readUpdatePackage(updatesDir), pkg)

    info = await (await fetch(`${baseUrl}/api/client-update`)).json() as any
    assert.deepEqual(info.data.package, { version: pkg.version, size: pkg.size, sha512: pkg.sha512 })

    const download = await fetch(`${baseUrl}/api/client-update/download`)
    assert.equal(download.status, 200)
    assert.equal(download.headers.get('x-update-version'), packageJson.version)
    assert.ok(Buffer.from(await download.arrayBuffer()).equals(bytes), '下载内容应与导入的安装包一致')

    // 旧包正被占用（客户端在下载、刚装过）时再次导入：不能报错，换成新包，旧文件删不掉就先留着
    const heldPath = installerPath(updatesDir, pkg)
    const held = fs.openSync(heldPath, 'r')
    const bytes2 = fakeInstaller('AIO DataCenter', packageJson.version)
    const source2 = path.join(tempDir, 'AIO DataCenter-Windows-Setup(2).exe')
    fs.writeFileSync(source2, bytes2)
    let pkg2: UpdatePackage
    try {
      pkg2 = await importUpdatePackage(updatesDir, source2)
    } finally {
      fs.closeSync(held)
    }
    assert.notEqual(installerPath(updatesDir, pkg2), heldPath)
    assert.deepEqual(readUpdatePackage(updatesDir), pkg2)
    const download2 = await fetch(`${baseUrl}/api/client-update/download`)
    assert.ok(Buffer.from(await download2.arrayBuffer()).equals(bytes2), '再次导入后应下载新包')

    // 没被占用时再导入，旧文件顺手删掉
    const pkg3 = await importUpdatePackage(updatesDir, source)
    assert.deepEqual(fs.readdirSync(updatesDir).sort(), [pkg3.file!, 'installer.json'].sort())

    // 安装包文件被动过（大小对不上）就当没有
    fs.appendFileSync(installerPath(updatesDir, pkg3), 'x')
    assert.equal(readUpdatePackage(updatesDir), null)

    console.log('✓ 客户端自动升级测试通过')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
