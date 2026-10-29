import assert from 'node:assert/strict'
import { sortStorageLocations } from './storageLocationOrder'

// TMP 第一；字母分组、组内按数值；其他写法放最后
assert.deepEqual(
  sortStorageLocations(['B2', 'A10', '二楼东', 'A9', 'TMP', 'A1', 'C1', 'A0', 'B10', 'B1', 'A11', '门口']),
  ['TMP', 'A0', 'A1', 'A9', 'A10', 'A11', 'B1', 'B2', 'B10', 'C1', '二楼东', '门口'],
)

// TMP 不分大小写；A-01、a3 这种写法也按字母 + 数字认
assert.deepEqual(sortStorageLocations(['A-02', 'a3', 'tmp', 'A1']), ['tmp', 'A1', 'A-02', 'a3'])

// 不改入参
const input = ['B1', 'A1']
sortStorageLocations(input)
assert.deepEqual(input, ['B1', 'A1'])

console.log('库位按编号排序测试通过')
