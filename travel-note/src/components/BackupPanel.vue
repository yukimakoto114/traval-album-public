<script setup lang="ts">
/**
 * 备份与配额面板（PLAN 阶段 8 · P8-1 / P8-2 / P8-3）
 *
 * 三条信息对用户最关键：
 *   1. 当前用了多少 / 上限多少，是否接近 80% 警戒线
 *   2. 能不能申请到持久化存储（Safari 下常常失败）
 *   3. 上次备份是什么时候 —— 没备份就等于数据随时可能消失
 */
import { computed, onMounted, ref } from 'vue'
import { estimateQuota, requestPersist, listPhotos } from '@/modules/db'
import {
  exportBackup,
  downloadBlob,
  inspectBackup,
  restoreBackup,
  type BackupInspection,
} from '@/modules/backup'

const usage = ref<{ usage: number; quota: number; ratio: number } | null>(null)
const photoCount = ref(0)
const persistState = ref<'unknown' | 'granted' | 'denied' | 'unsupported'>('unknown')
const busy = ref(false)
const busyText = ref('')
const progress = ref(0)
const message = ref<string | null>(null)
const errorMessage = ref<string | null>(null)

const pendingFile = ref<File | null>(null)
const inspection = ref<BackupInspection | null>(null)
const clearFirst = ref(true)
const includeBlobs = ref(true)
const lastBackupAt = ref<string | null>(null)

const fileInput = ref<HTMLInputElement | null>(null)

const WARN_RATIO = 0.8

const usageText = computed(() => {
  const u = usage.value
  if (!u || u.quota === 0) return '未知'
  const used = (u.usage / 1024 / 1024).toFixed(0)
  const total = (u.quota / 1024 / 1024).toFixed(0)
  return used + ' MB / ' + total + ' MB（' + (u.ratio * 100).toFixed(1) + '%）'
})

const usageLevel = computed<'ok' | 'warn' | 'danger'>(() => {
  const r = usage.value?.ratio ?? 0
  if (r >= WARN_RATIO) return 'danger'
  if (r >= 0.5) return 'warn'
  return 'ok'
})

async function refreshStatus(): Promise<void> {
  usage.value = await estimateQuota()
  photoCount.value = (await listPhotos()).length
  if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
    const already = await navigator.storage.persisted()
    persistState.value = already ? 'granted' : 'unknown'
  } else {
    persistState.value = 'unsupported'
  }
  lastBackupAt.value = localStorage.getItem('travel-note:last-backup')
}

async function grantPersist(): Promise<void> {
  const r = await requestPersist()
  persistState.value = !r.supported ? 'unsupported' : r.granted ? 'granted' : 'denied'
  message.value = r.supported
    ? r.granted
      ? '已获得持久化存储授权，数据不容易被系统回收'
      : '未获得授权：浏览器可能在空间紧张时清理数据，请定期备份'
    : '当前浏览器不支持持久化申请'
  await refreshStatus()
}

async function doExport(): Promise<void> {
  if (busy.value) return
  if (photoCount.value === 0) {
    errorMessage.value = '还没有照片可备份'
    return
  }
  busy.value = true
  errorMessage.value = null
  message.value = null
  progress.value = 0
  try {
    const result = await exportBackup((stage, ratio) => {
      busyText.value = stage
      progress.value = Math.round(ratio * 100)
    })
    downloadBlob(result.blob, result.filename)
    const at = new Date().toISOString()
    localStorage.setItem('travel-note:last-backup', at)
    lastBackupAt.value = at
    const m = result.manifest
    message.value =
      '备份完成：' + m.counts.photos + ' 张照片、' + m.counts.overrides + ' 条校准、' +
      m.counts.customPois + ' 个自建地点，大小 ' + (result.blob.size / 1024 / 1024).toFixed(1) + ' MB'
  } catch (err) {
    errorMessage.value = '备份失败：' + (err instanceof Error ? err.message : String(err))
  } finally {
    busy.value = false
    busyText.value = ''
  }
}

function pickFile(): void {
  fileInput.value?.click()
}

async function onFilePicked(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  pendingFile.value = file
  inspection.value = await inspectBackup(file)
  message.value = null
  errorMessage.value = null
}

async function doRestore(): Promise<void> {
  const file = pendingFile.value
  if (!file || busy.value) return
  if (!inspection.value?.ok) {
    errorMessage.value = '备份包不可用：' + (inspection.value?.problem ?? '未知原因')
    return
  }
  busy.value = true
  errorMessage.value = null
  progress.value = 0
  try {
    const r = await restoreBackup(
      file,
      { clearFirst: clearFirst.value, includeBlobs: includeBlobs.value },
      (stage, ratio) => {
        busyText.value = stage
        progress.value = Math.round(ratio * 100)
      },
    )
    message.value =
      '恢复完成：' + r.photos + ' 张照片、' + r.blobs + ' 个原图、' + r.overrides +
      ' 条校准、' + r.customPois + ' 个自建地点'
    pendingFile.value = null
    inspection.value = null
    await refreshStatus()
  } catch (err) {
    errorMessage.value = '恢复失败：' + (err instanceof Error ? err.message : String(err))
  } finally {
    busy.value = false
    busyText.value = ''
  }
}

function cancelRestore(): void {
  pendingFile.value = null
  inspection.value = null
}

onMounted(() => {
  void refreshStatus()
})
</script>

<template>
  <section class="card">
    <div class="card-head">
      <h2>备份与配额</h2>
      <span class="tag" :class="'tag-' + usageLevel">{{ (usage?.ratio ?? 0) >= 0.8 ? '空间紧张' : '正常' }}</span>
    </div>

    <dl class="kv">
      <div>
        <dt>存储占用</dt>
        <dd>{{ usageText }}</dd>
      </div>
      <div>
        <dt>照片数量</dt>
        <dd>{{ photoCount }} 张</dd>
      </div>
      <div>
        <dt>持久化</dt>
        <dd>
          <span v-if="persistState === 'granted'" class="ok-text">已授权</span>
          <span v-else-if="persistState === 'denied'" class="warn-text">被拒绝</span>
          <span v-else-if="persistState === 'unsupported'" class="muted">不支持</span>
          <span v-else class="muted">未申请</span>
        </dd>
      </div>
      <div>
        <dt>上次备份</dt>
        <dd>{{ lastBackupAt ? new Date(lastBackupAt).toLocaleString('zh-CN') : '从未备份' }}</dd>
      </div>
    </dl>

    <p v-if="(usage?.ratio ?? 0) >= 0.8" class="warn-box small">
      存储已用超过 80%。继续导入可能失败，建议先导出备份再清理。
    </p>
    <p v-if="!lastBackupAt && photoCount > 0" class="warn-box small">
      还没有备份过。Safari / iOS 在 7 天不访问后会清空本地数据，备份是唯一保险。
    </p>

    <div class="actions-row">
      <button v-if="persistState !== 'granted'" class="btn btn-sm" type="button" @click="grantPersist">
        申请持久化存储
      </button>
      <button class="btn btn-sm btn-primary" type="button" :disabled="busy || photoCount === 0" @click="doExport">
        {{ busy ? '处理中…' : '导出全量备份' }}
      </button>
      <button class="btn btn-sm" type="button" :disabled="busy" @click="pickFile">导入备份</button>
      <input ref="fileInput" type="file" accept=".zip,application/zip" hidden @change="onFilePicked" />
    </div>

    <div v-if="busy" class="progress-box">
      <p class="small">{{ busyText }} · {{ progress }}%</p>
      <div class="bar"><div class="bar-fill" :style="{ width: progress + '%' }"></div></div>
    </div>

    <div v-if="inspection" class="restore-box">
      <p class="small">
        备份包：
        <template v-if="inspection.ok">
          {{ inspection.manifest.counts.photos }} 张照片、
          {{ inspection.manifest.counts.overrides }} 条校准、
          {{ inspection.manifest.counts.customPois }} 个自建地点，
          创建于 {{ new Date(inspection.manifest.createdAt).toLocaleString('zh-CN') }}
        </template>
        <template v-else>
          <span class="err-text">{{ inspection.problem }}</span>
        </template>
      </p>
      <label class="small check-row">
        <input v-model="clearFirst" type="checkbox" />
        先清空现有数据（推荐，恢复到备份那一刻的状态）
      </label>
      <label class="small check-row">
        <input v-model="includeBlobs" type="checkbox" />
        包含原图（不勾选则只恢复元数据）
      </label>
      <div class="actions-row">
        <button
          class="btn btn-sm btn-primary"
          type="button"
          :disabled="busy || !inspection.ok"
          @click="doRestore"
        >
          开始恢复
        </button>
        <button class="btn btn-sm" type="button" :disabled="busy" @click="cancelRestore">取消</button>
      </div>
    </div>

    <p v-if="message" class="ok-text small">{{ message }}</p>
    <p v-if="errorMessage" class="err-text small">{{ errorMessage }}</p>
  </section>
</template>

<style scoped>
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.card-head h2 { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-dim); }
.tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid transparent; }
.tag-ok { color: var(--ok); background: var(--ok-soft); border-color: rgba(53,196,139,.3); }
.tag-warn { color: var(--warn); background: var(--warn-soft); border-color: rgba(242,169,59,.3); }
.tag-danger { color: var(--danger); background: var(--danger-soft); border-color: rgba(244,102,126,.35); }
.actions-row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
.warn-box { margin: 8px 0 0; padding: 7px 9px; border-radius: 8px; background: var(--warn-soft); border: 1px solid rgba(242,169,59,.3); color: var(--warn); line-height: 1.5; }
.progress-box { margin-top: 10px; }
.progress-box p { margin: 0 0 5px; color: var(--text-dim); }
.bar { height: 5px; border-radius: 999px; background: var(--card-border); overflow: hidden; }
.bar-fill { height: 100%; background: var(--accent); transition: width .2s ease; }
.restore-box { margin-top: 10px; padding: 10px; border-radius: 9px; background: var(--bg-soft); border: 1px solid var(--card-border); display: grid; gap: 6px; }
.restore-box p { margin: 0; }
.check-row { display: flex; align-items: center; gap: 6px; color: var(--text-dim); }
.ok-text { color: var(--ok); margin-top: 8px; }
.err-text { color: var(--danger); margin-top: 8px; }
.warn-text { color: var(--warn); }
.muted { color: var(--text-dim); }
.small { font-size: 12px; }
</style>
