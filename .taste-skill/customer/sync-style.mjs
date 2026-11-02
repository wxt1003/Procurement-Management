import { readFileSync, writeFileSync } from 'node:fs'
const target = 'specs/002-inventory/prototypes/customer-view-v1.html'
const html = readFileSync(target, 'utf8')
writeFileSync(target, html.replace(/<style>[\s\S]*?<\/style>/, '<style>\n' + readFileSync('.taste-skill/customer/redesign.css', 'utf8') + '\n</style>'))
