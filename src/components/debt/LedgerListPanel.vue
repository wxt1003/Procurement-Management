<script setup lang="ts">
import Button from 'primevue/button'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { customerTypeIcon, customerTypeLabel, ledgerStatusLabel, usesCustomerContact, ledgerContactName, ledgerContactPhone } from '../../domain/ledgerPresentation'

const {
  loading,
  filtered,
  inlineLedger,
  newLedgerVisible,
  openInline,
  copyLedgerText,
} = useLedgerWorkspace()
</script>

<template>
  <div class="ledger-list">
    <div class="ledger-card-scroll">
      <div v-if="loading" class="pv-empty">加载账本中…</div>
      <div v-else-if="filtered.length === 0" class="pv-empty">
        <FluentIcon name="book" :size="32" />
        <p>暂无账本</p>
        <Button size="small" @click="newLedgerVisible = true">
          <FluentIcon name="add" :size="14" />
          <span>新建账本</span>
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
                <div class="ledger-card-title-wrap">
                  <div class="ledger-card-title">{{ l.address }}</div>
                  <div class="ledger-card-customer">
                    <FluentIcon :name="customerTypeIcon(l.type)" :size="14" />
                    <span>{{ l.customer }}</span>
                    <span class="ledger-type-pill" :class="`type-${l.type.toLowerCase()}`">{{ customerTypeLabel(l.type) }}</span>
                    <span v-if="l.customerStatus === 'INACTIVE'" class="ledger-customer-pill inactive">
                      <FluentIcon name="person" :size="12" />不活跃客户
                    </span>
                    <span class="ledger-status-pill" :class="l.status === 'ACTIVE' ? 'active' : 'muted'">
                      <span></span>{{ ledgerStatusLabel(l.status) }}
                    </span>
                  </div>
                </div>
                <div class="ledger-card-amount">
                  <div class="ledger-card-amount-value num"
                       :class="{ 'num-debt': l.total > 0, 'num-credit': l.total < 0, 'pv-muted': l.total === 0 }">
                    {{ l.total < 0 ? `¥(${Math.abs(l.total).toLocaleString()})` : `¥${l.total.toLocaleString()}` }}
                  </div>
                </div>
              </div>

              <div class="ledger-card-contact" :class="{ inherited: usesCustomerContact(l) }">
                <span class="ledger-contact-source" :title="usesCustomerContact(l) ? '该地址未单独设置联系人，当前显示所属客户信息' : '该地址已单独设置联系人'">
                  <FluentIcon :name="usesCustomerContact(l) ? 'people' : 'location'" :size="12" />
                  {{ usesCustomerContact(l) ? '客户联系人 · 沿用' : '地址联系人' }}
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
.pv-empty { padding: 40px; text-align: center; color: var(--text-secondary, #525866); font-family: inherit; font-size: 13px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.pv-empty i { font-size: 32px; color: var(--text-tertiary, #868C98); }
.pv-empty p { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-primary, #272835); }
.pv-muted { color: var(--text-tertiary, #868C98); }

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
.ledger-card-scroll { flex: 1; min-height: 0; overflow: auto; padding: 8px; }
.ledger-card-scroll::-webkit-scrollbar { width: 4px; }
.ledger-card-scroll::-webkit-scrollbar-thumb { border-radius: 999px; background: var(--fui-stroke-1, #D1D1D1); }
.ledger-card-list { display: flex; flex-direction: column; gap: 8px; }

/* Address cards */
.ledger-card {
  position: relative;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  padding: 11px 15px 11px 16px;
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
  top: 0;
  bottom: 0;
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
  background: var(--fui-neutral-hover, rgba(0, 0, 0, .04));
  box-shadow: var(--fui-shadow-card);
}
.ledger-card.selected {
  border-color: var(--fui-brand, #0F6CBD);
  background: var(--fui-brand-subtle, #EBF3FC);
  box-shadow: var(--fui-shadow-card);
}
.ledger-card:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #000000) !important;
  outline-offset: 2px !important;
}
.ledger-card.archived { opacity: .55; filter: grayscale(.15); }

.ledger-card-inner { display: block; }
.ledger-card-main { flex: 1; min-width: 0; }
.ledger-card-top { display: flex; align-items: flex-start; gap: 12px; position: relative; padding-right: 132px; }
.ledger-card-title-wrap { min-width: 0; flex: 1; }
.ledger-card-title {
  display: -webkit-box;
  overflow: hidden;
  font-family: inherit;
  font-size: 15px;
  line-height: 1.42;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  white-space: normal;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.ledger-card-customer {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  margin-top: 6px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-3, #616161);
  flex-wrap: wrap;
}
.ledger-card-customer i { flex-shrink: 0; font-size: 12px; color: var(--fui-text-3, #616161); }
.ledger-card-customer span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ledger-card-customer .ledger-type-pill { margin-left: 3px; }
.ledger-card-customer .ledger-status-pill { flex: 0 0 auto; margin-left: 2px; padding: 2px 6px; font-size: 9.5px; }
.ledger-card-customer .ledger-customer-pill { flex: 0 0 auto; padding: 2px 6px; font-size: 9.5px; }

.ledger-card-amount { position: absolute; right: 0; bottom: 1px; width: 120px; min-width: 120px; margin-left: 0; display: flex; flex-direction: column; align-items: flex-end; justify-content: flex-end; gap: 2px; flex-shrink: 0; text-align: right; }
.ledger-card-amount-value { width: 100%; font-family: var(--fui-font-number, var(--font-mono)); font-size: 19px; line-height: 1.15; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--fui-text-1, #242424); letter-spacing: -.02em; text-align: right; }

.ledger-type-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid;
}
.ledger-type-logo i { font-size: 18px; }
.ledger-type-logo.type-company { color: var(--status-info-solid, #2563eb); background: var(--status-info-bg, #eff6ff); border-color: var(--status-info-border, #bfdbfe); }
.ledger-type-logo.type-individual { color: var(--status-success-solid, #16a34a); background: var(--status-success-bg, #f0fdf4); border-color: var(--status-success-border, #bbf7d0); }
.ledger-type-logo.type-retail { color: var(--status-warning-text, #b06000); background: var(--status-warning-bg, #fef8eb); border-color: var(--status-warning-border, #f9e2af); }

.ledger-type-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--radius-sm, 4px);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
}
.ledger-type-pill.type-company { color: var(--status-info-text, #1e40af); background: var(--status-info-bg, #eff6ff); }
.ledger-type-pill.type-individual { color: var(--status-success-solid, #16a34a); background: var(--status-success-bg, #f0fdf4); }
.ledger-type-pill.type-retail { color: var(--status-warning-text, #b06000); background: var(--status-warning-bg, #fef8eb); }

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
  color: var(--text-secondary, #525866);
  font-family: inherit;
  font-size: 12px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ledger-meta-chip i { flex: 0 0 auto; font-size: 12px; color: var(--text-tertiary, #868C98); }
button.ledger-meta-chip { cursor: pointer; transition: all .15s ease; }
button.ledger-meta-chip:hover { border-color: transparent; background: transparent; color: var(--fui-brand, #0F6CBD); }
button.ledger-meta-chip .ledger-copy-icon { margin-left: 2px; font-size: 12px; opacity: .55; }
button.ledger-meta-chip:hover .ledger-copy-icon { color: var(--fui-brand, #0F6CBD); opacity: 1; }

.ledger-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  padding: 3px 10px;
  border-radius: var(--radius-pill, 9999px);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}
.ledger-status-pill span { width: 6px; height: 6px; border-radius: 999px; background: currentColor; }
.ledger-status-pill.active { background: var(--status-warning-bg, #fef8eb); color: var(--status-warning-text, #b06000); border: 1px solid var(--status-warning-border, #f9e2af); }
.ledger-status-pill.muted { background: var(--color-canvas-soft, #f4efe9); color: var(--color-body-mid, #525252); border: 1px solid var(--color-border-subtle, #eae5d9); }

.ledger-customer-pill { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: var(--radius-pill, 9999px);
                        font-size: 11px; font-weight: 500; white-space: nowrap; }
.ledger-customer-pill.inactive { background: var(--status-danger-bg, #fef2f2); color: var(--status-danger-solid, #dc2626); }
.ledger-customer-pill i { font-size: 12px; }

.ledger-card-contact {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
}
.ledger-contact-source {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: var(--radius-sm, 5px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.ledger-contact-source i { font-size: 12px; }
.ledger-card-contact.inherited .ledger-contact-source { background: var(--color-canvas-soft, #f4efe9); color: var(--color-body-mid, #525252); }
.ledger-contact-values { min-width: 0; display: flex; align-items: center; justify-content: flex-end; gap: 8px; overflow: hidden; }
.ledger-contact-empty { color: var(--color-ink-faint, #64748B); font-size: 12px; white-space: nowrap; }

/* Number utilities (scoped) */
.num { font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-weight: 600; }
.num-debt { color: var(--status-danger-solid, #dc2626); }
.num-credit { color: var(--fui-brand, #0F6CBD); }

@media (max-width: 1180px) {
  .ledger-list { width: 100%; min-height: 420px; }
  .ledger-card-top { gap: 12px; padding-right: 108px; }
  .ledger-card-title { flex-basis: 100%; }
  .ledger-card-amount { width: 98px; min-width: 98px; justify-content: flex-end; text-align: right; }
  .ledger-card-amount-value { font-size: 15px; text-align: right; }
}
</style>
