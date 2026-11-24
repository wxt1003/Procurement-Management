<script setup lang="ts">
import Button from 'primevue/button'
import { computed } from 'vue'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { SORT_CYCLE } from '../../composables/useLedgerFilters'
import { customerTypeIcon, customerTypeLabel, ledgerStatusLabel, usesCustomerContact, ledgerContactName, ledgerContactPhone } from '../../domain/ledgerPresentation'

const {
  loading,
  ledgers,
  ledgersError,
  load,
  filtered,
  inlineLedger,
  quickLedgerVisible,
  hideSettledActiveLedgers,
  sortMode,
  reminderCountByLedger,
  openInline,
  copyLedgerText,
  exportAllDebtSummary,
} = useLedgerWorkspace()

/** 金额排序：默认（最后流水最新）→ 金额由大到小 → 金额由小到大 → 默认 */
const SORT_HINT = {
  lastTxDesc: { icon: 'arrow-sort', tip: '按金额排序：点击改为金额由大到小' },
  amountDesc: { icon: 'chevron-down', tip: '金额由大到小：点击改为金额由小到大' },
  amountAsc: { icon: 'chevron-up', tip: '金额由小到大：点击恢复默认排序（最后流水最新）' },
} as const

const sortHint = computed(() => SORT_HINT[sortMode.value])
const sortByAmount = computed(() => sortMode.value !== 'lastTxDesc')

function cycleSort() {
  const next = (SORT_CYCLE.indexOf(sortMode.value) + 1) % SORT_CYCLE.length
  sortMode.value = SORT_CYCLE[next]
}
</script>

<template>
  <div class="ledger-list">
    <header class="ledger-list-head">
      <button
        type="button"
        class="ledger-head-btn"
        :class="{ 'is-on': hideSettledActiveLedgers }"
        :aria-pressed="hideSettledActiveLedgers"
        :title="hideSettledActiveLedgers ? '点击恢复显示已结清地址' : '只看还有往来款的地址'"
        @click="hideSettledActiveLedgers = !hideSettledActiveLedgers"
      >
        <FluentIcon :name="hideSettledActiveLedgers ? 'filter-dismiss' : 'filter'" :size="13" />
        <span>隐藏已结清地址</span>
      </button>
      <button
        type="button"
        class="ledger-head-btn ledger-sort-btn"
        :class="{ 'is-on': sortByAmount }"
        :aria-pressed="sortByAmount"
        :title="sortHint.tip"
        :aria-label="sortHint.tip"
        @click="cycleSort"
      >
        <span>金额</span>
        <FluentIcon :name="sortHint.icon" :size="13" />
      </button>
      <span class="ledger-list-count">共 {{ filtered.length }} / {{ ledgers.length }} 个账本</span>
      <button
        type="button"
        class="ledger-head-btn ledger-head-icon-btn"
        aria-label="打印所有欠款"
        v-tooltip.top="'打印所有欠款'"
        @click="exportAllDebtSummary()"
      >
        <FluentIcon name="print" :size="14" />
      </button>
    </header>
    <div class="ledger-card-scroll">
      <div v-if="loading" class="pv-empty">加载账本中…</div>
      <div v-else-if="ledgersError && ledgers.length === 0" class="pv-empty">
        <FluentIcon name="warning" :size="32" />
        <p>账本列表加载失败：{{ ledgersError }}</p>
        <Button size="small" outlined @click="load()">
          <FluentIcon name="sync" :size="14" />
          <span>重新加载</span>
        </Button>
      </div>
      <div v-else-if="filtered.length === 0" class="pv-empty">
        <FluentIcon name="book" :size="32" />
        <p>暂无账本</p>
        <Button size="small" @click="quickLedgerVisible = true">
          <FluentIcon name="flash" :size="14" />
          <span>快速建档</span>
        </Button>
      </div>
      <div v-else class="ledger-card-list">
        <article
          v-for="l in filtered"
          :key="l.id"
          tabindex="0"
          role="button"
          :aria-selected="inlineLedger?.id === l.id"
          class="ledger-card"
          :class="{
            selected: inlineLedger?.id === l.id,
            archived: l.status === 'ARCHIVED',
            'has-debt': l.total > 0,
            'has-credit': l.total < 0,
            'has-neutral': l.status === 'ARCHIVED' || l.total === 0,
          }"
          @click="openInline(l)"
          @keydown.enter.prevent="openInline(l)"
          @keydown.space.prevent="openInline(l)"
        >
          <div class="ledger-card-inner">
            <div class="ledger-card-main">
              <div class="ledger-card-top">
                <div class="ledger-card-title">{{ l.address }}</div>
                <div class="ledger-card-amount">
                  <div class="ledger-card-amount-value num"
                       :class="{ 'num-debt': l.total > 0, 'num-credit': l.total < 0, 'pv-muted': l.total === 0 }">
                    {{ l.total < 0 ? `¥(${Math.abs(l.total).toLocaleString()})` : `¥${l.total.toLocaleString()}` }}
                  </div>
                </div>
              </div>

              <div class="ledger-card-meta">
                <div class="ledger-card-customer">
                  <FluentIcon :name="customerTypeIcon(l.type)" :size="14" class="ledger-customer-icon" />
                  <span class="ledger-customer-name">{{ l.customer }}</span>
                  <span class="ledger-meta-sep" aria-hidden="true">·</span>
                  <span class="ledger-type-text">{{ customerTypeLabel(l.type) }}</span>
                  <span v-if="l.customerStatus === 'INACTIVE'" class="ledger-inactive-tag">不活跃</span>
                </div>
                <div v-if="reminderCountByLedger.get(l.id) || l.status === 'ARCHIVED'" class="ledger-card-badges">
                  <span
                    v-if="reminderCountByLedger.get(l.id)"
                    class="ledger-reminder-pill"
                    :title="`该地址有 ${reminderCountByLedger.get(l.id)} 笔资金流水待同步到账本`"
                  >
                    <span class="ledger-reminder-dot"></span>{{ reminderCountByLedger.get(l.id) }} 笔待办
                  </span>
                  <span v-if="l.status === 'ARCHIVED'" class="ledger-archived-pill">
                    {{ ledgerStatusLabel(l.status) }}
                  </span>
                </div>
              </div>

              <div class="ledger-card-contact" :class="{ inherited: usesCustomerContact(l) }">
                <span class="ledger-contact-source" :title="usesCustomerContact(l) ? '该地址未单独设置联系人，当前显示所属客户信息' : '该地址已单独设置联系人'">
                  <FluentIcon :name="usesCustomerContact(l) ? 'people' : 'location'" :size="12" class="ledger-source-icon" />
                  {{ usesCustomerContact(l) ? '沿用客户联系人' : '地址联系人' }}
                </span>
                <div class="ledger-contact-values">
                  <button v-if="ledgerContactName(l)" type="button" class="ledger-meta-chip" title="复制联系人" aria-label="复制联系人"
                          @click.stop="copyLedgerText(ledgerContactName(l), '联系人')">
                    <FluentIcon name="person" :size="12" />{{ ledgerContactName(l) }}<FluentIcon name="copy" :size="10" class="ledger-copy-icon" />
                  </button>
                  <button v-if="ledgerContactPhone(l)" type="button" class="ledger-meta-chip" title="复制联系电话" aria-label="复制联系电话"
                          @click.stop="copyLedgerText(ledgerContactPhone(l), '联系电话')">
                    <FluentIcon name="phone" :size="12" />{{ ledgerContactPhone(l) }}<FluentIcon name="copy" :size="10" class="ledger-copy-icon" />
                  </button>
                  <span v-if="!ledgerContactPhone(l)" class="ledger-contact-empty">未填写电话</span>
                </div>
              </div>

            </div>
          </div>
        </article>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pv-empty { padding: 48px; text-align: center; color: var(--fui-text-2); font-family: inherit; font-size: var(--fui-fs-base); display: flex; flex-direction: column; align-items: center; gap: 8px; }
.pv-empty i { font-size: var(--fui-icon-lg); color: var(--fui-text-3); }
.pv-empty p { margin: 0; font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.pv-muted { color: var(--fui-text-3); }

.ledger-list {
  width: 42%;
  min-width: 0;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card);
  overflow: hidden;
}
.ledger-list-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding: 8px 10px 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
  background: var(--fui-neutral-bg-1, #FFFFFF);
}

/* 排序按钮只负责把自己和右边的计数顶到右侧，外观走 .ledger-head-btn */
.ledger-sort-btn {
  margin-left: auto;
}

.ledger-list-count {
  color: var(--fui-text-3, #616161);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

/*
 * 头栏里的两个控件（隐藏已结清 / 金额排序）共用这一套：和 CustomerView 的
 * 「清除筛选」同一种无边框图标文字按钮，hover 才上底色；生效时常驻品牌色底。
 */
.ledger-head-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  padding: 4px 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3, #616161);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.ledger-head-btn:hover {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, .04));
  color: var(--fui-text-1, #242424);
}

.ledger-head-btn.is-on {
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
}

.ledger-head-btn.is-on:hover {
  background-color: var(--fui-brand-subtle-hover, #CFE4FA);
  color: var(--fui-brand, #0F6CBD);
}

.ledger-head-icon-btn {
  justify-content: center;
  padding: 4px;
}

.ledger-card-scroll { flex: 1; min-height: 0; overflow: auto; padding: 8px; }
.ledger-card-scroll::-webkit-scrollbar { width: 4px; }
.ledger-card-scroll::-webkit-scrollbar-thumb { border-radius: 999px; background: var(--fui-stroke-1, #D1D1D1); }
.ledger-card-list { display: flex; flex-direction: column; gap: 8px; }

/* Address cards */
.ledger-card {
  position: relative;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-left: 0;
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  padding: 12px 16px 12px 16px;
  cursor: pointer;
  box-shadow: none;
  overflow: hidden;
  transition: border-color 120ms ease, background-color 120ms ease, box-shadow 120ms ease;
}

/* Left semantic status strip — Covers full left edge up to rounded corners */
.ledger-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: -1px;
  bottom: -1px;
  width: 4px;
  border-top-left-radius: inherit;
  border-bottom-left-radius: inherit;
  background: var(--fui-stroke-1, #D1D1D1);
  transition: background-color 120ms ease;
  z-index: 1;
}
.ledger-card.has-debt::before { background: var(--fui-danger-fg, #BC1010); }
.ledger-card.has-credit::before { background: var(--fui-brand, #0F6CBD); }
.ledger-card.has-neutral::before { background: var(--fui-stroke-1, #D1D1D1); }

.ledger-card:hover {
  border-color: var(--fui-stroke-1, #D1D1D1);
  border-left: 0;
  background: var(--fui-neutral-hover, rgba(0, 0, 0, .04));
  box-shadow: var(--fui-shadow-card);
}
.ledger-card.selected {
  border-color: var(--fui-brand, #0F6CBD);
  border-left: 0;
  background: var(--fui-brand-subtle, #EBF3FC);
  box-shadow: var(--fui-shadow-card);
}
.ledger-card:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1, #0F6CBD) !important;
  outline-offset: 2px;
}
.ledger-card.archived { opacity: .55; filter: grayscale(.15); }

.ledger-card-inner { display: block; }
.ledger-card-main { flex: 1; min-width: 0; }
/* 三层网格：第 1 行地址↔金额，第 2 行客户属性↔待办/归档角标，第 3 行来源↔联系 */
.ledger-card-top {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 12px;
}
.ledger-card-title {
  display: -webkit-box;
  overflow: hidden;
  font-family: inherit;
  font-size: var(--fui-fs-lg);
  line-height: 1.4;
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: normal;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.ledger-card-amount {
  flex-shrink: 0;
  text-align: right;
}
.ledger-card-amount-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xl);
  line-height: 1.15;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--fui-text-1);
  letter-spacing: -.02em;
  text-align: right;
}

.ledger-card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  min-height: 20px;
  margin-top: 6px;
}
.ledger-card-customer {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-family: inherit;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
}
.ledger-customer-icon {
  flex-shrink: 0;
  color: var(--fui-text-3);
}
.ledger-customer-name {
  min-width: 0;
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ledger-meta-sep {
  flex-shrink: 0;
  color: var(--fui-text-disabled);
}
.ledger-type-text {
  flex-shrink: 0;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}
.ledger-inactive-tag {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  height: 18px;
  padding: 0 4px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}
.ledger-card-badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.ledger-meta-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  min-height: 20px;
  overflow: hidden;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ledger-meta-chip i { flex: 0 0 auto; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
button.ledger-meta-chip { cursor: pointer; transition: all .15s ease; }
button.ledger-meta-chip:hover { border-color: transparent; background: transparent; color: var(--fui-brand); }
button.ledger-meta-chip .ledger-copy-icon { margin-left: 2px; font-size: var(--fui-fs-sm); opacity: .55; }
button.ledger-meta-chip:hover .ledger-copy-icon { color: var(--fui-brand); opacity: 1; }

/* 待办角标 —— 卡片内唯一高饱和语义胶囊，提醒该地址有待同步资金流水 */
.ledger-reminder-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--fui-danger-stroke);
  border-radius: var(--fui-radius-full);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}
.ledger-reminder-dot {
  width: 5px;
  height: 5px;
  flex-shrink: 0;
  border-radius: var(--fui-radius-full);
  background: currentColor;
}

/* 归档标签 —— 正常记账中不显示，仅已归档账本显示 */
.ledger-archived-pill {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.ledger-card-contact {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--fui-stroke-subtle);
}
.ledger-card.selected .ledger-card-contact {
  border-top-color: var(--fui-brand-border);
}
.ledger-contact-source {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
}
.ledger-source-icon {
  flex-shrink: 0;
  color: var(--fui-brand);
}
.ledger-card-contact.inherited .ledger-contact-source {
  color: var(--fui-text-3);
  font-weight: 400;
}
.ledger-card-contact.inherited .ledger-source-icon {
  color: var(--fui-text-3);
}
.ledger-contact-values { min-width: 0; display: flex; align-items: center; justify-content: flex-end; gap: 8px; overflow: hidden; }
.ledger-contact-empty { color: var(--fui-text-3); font-size: var(--fui-fs-sm); white-space: nowrap; }

/* Number utilities (scoped) */
.num { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-weight: 600; }
.num-debt { color: var(--fui-danger-fg); }
.num-credit { color: var(--fui-brand); }

@media (max-width: 1180px) {
  .ledger-list { width: 100%; min-height: 420px; }
  .ledger-card-amount-value { font-size: var(--fui-fs-lg); }
}
</style>
