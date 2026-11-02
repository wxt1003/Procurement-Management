import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parse, compileScript } from '@vue/compiler-sfc'
import { build } from 'esbuild'

const root = process.cwd()
const out = path.join(root, '.taste-skill/preview')
mkdirSync(out, { recursive: true })
const component = path.join(root, 'src/components/stock/InboundApproveConfirm.vue')
const { descriptor } = parse(readFileSync(component, 'utf8'))
const css = ['src/styles/fluent-tokens.css', 'src/styles/app-typography.css', 'src/style.css'].map(p => readFileSync(p, 'utf8')).join('\n').replaceAll("../assets/fonts/", '../../src/assets/fonts/') + descriptor.styles.map(s => s.content).join('\n')
writeFileSync(path.join(out, 'preview.css'), css)
writeFileSync(path.join(out, 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>审核入库弹窗预览</title><link rel="stylesheet" href="preview.css"></head><body><div id="app"></div><script src="preview.js"></script></body></html>')
await build({
  stdin: {
    contents: `import {createApp, h, onMounted} from 'vue';
      import {installPrimeVue} from './src/primevue'; import {useConfirm} from 'primevue/useconfirm';
      import {payload} from './.taste-skill/preview-data.mjs';
      import InboundConfirm, {INBOUND_APPROVE_CONFIRM_GROUP} from './src/components/stock/InboundApproveConfirm.vue';
      async function main(){
        const app=createApp({setup(){const confirm=useConfirm(); onMounted(()=>{window.openInbound=(inbound)=>confirm.require({group:INBOUND_APPROVE_CONFIRM_GROUP,header:inbound.header,inbound,accept:()=>window.events.push('accept'),reject:()=>window.events.push('reject'),onHide:()=>window.events.push('hide')});window.openInbound(payload)});return()=>h(InboundConfirm)}});
        await installPrimeVue(app);
        app.component('FluentIcon',{props:['name','size'],setup:p=>()=>h('svg',{width:p.size,height:p.size,viewBox:'0 0 16 16',fill:'none','aria-hidden':true},[h('path',{d:p.name==='dismiss'?'M4 4L12 12M12 4L4 12':'M8 3v6m0 3v1',stroke:'currentColor','stroke-width':1.5})])});
        window.events=[];window.previewPayload=payload;app.mount('#app');
      } main();`,
    resolveDir: root, loader: 'ts',
  },
  outfile: path.join(out, 'preview.js'), bundle: true, platform: 'browser', format: 'iife',
  define: {'process.env.NODE_ENV':'"test"', __VUE_OPTIONS_API__:'true', __VUE_PROD_DEVTOOLS__:'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'},
  plugins: [{name:'vue-preview',setup(build){build.onLoad({filter:/\.vue$/},()=>({contents:compileScript(descriptor,{id:'inbound-preview',inlineTemplate:true}).content,loader:'ts',resolveDir:path.dirname(component)}))}}],
})
console.log('Compiled real InboundApproveConfirm with project theme and fonts')
