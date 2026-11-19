/**
 * 展示端入口（PLAN 阶段 4 · P4-1）
 *
 * 独立打包的只读 SPA，与编辑端共用数据结构但不共用编辑能力。
 * 构建产物会被复制进 published/{id}/assets/，随发布一起分发。
 */
import { createApp } from 'vue'
import App from './App.vue'
import 'leaflet/dist/leaflet.css'
import './styles/showcase.css'
import './styles/components.css'

createApp(App).mount('#app')
