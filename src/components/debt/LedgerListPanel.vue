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
          <i class="ti ti-book-off"></i>
          <p>暂无账本</p>
        <Button icon="ti ti-plus" label="新建账本" size="small" @click="newLedgerVisible = true" />
        </div>
        <div v-else class="ledger-card-list">
          <article
            v-for="l in filtered"
            :key="l.id"
            class="ledger-card"
            :class="{
              selected: inlineLedger?.id === l.id,
              archived: l.status === 'ARCHIVED',
              'has-debt': l.total > 0,
              'has-credit': l.total < 0,
              'has-neutral': l.status === 'ARCHIVED' || l.total === 0,
            }"
            @click="openInline(l)"
          >
            <div class="ledger-card-inner">
              <div class="ledger-card-main">
                <div class="ledger-card-top">
                  <div class="ledger-card-title-wrap">
                    <div class="ledger-card-title">{{ l.address }}</div>
                    <div class="ledger-card-customer">
                      <i :class="customerTypeIcon(l.type)"></i>
                      <span>{{ l.customer }}</span>
                      <span class="ledger-type-pill" :class="`type-${l.type.toLowerCase()}`">{{ customerTypeLabel(l.type) }}</span>
                      <span v-if="l.customerStatus === 'INACTIVE'" class="ledger-customer-pill inactive">
                        <i class="ti ti-user-off"></i>不活跃客户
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
                    <i :class="usesCustomerContact(l) ? 'ti ti-users' : 'ti ti-map-pin'"></i>
                    {{ usesCustomerContact(l) ? '客户联系人 · 沿用' : '地址联系人' }}
                  </span>
                  <div class="ledger-contact-values">
                    <button v-if="ledgerContactName(l)" type="button" class="ledger-meta-chip" title="复制联系人" aria-label="复制联系人"
                            @click.stop="copyLedgerText(ledgerContactName(l), '联系人')">
                      <i class="ti ti-user"></i>{{ ledgerContactName(l) }}<i class="ti ti-copy ledger-copy-icon"></i>
                    </button>
                    <button v-if="ledgerContactPhone(l)" type="button" class="ledger-meta-chip" title="复制联系电话" aria-label="复制联系电话"
                            @click.stop="copyLedgerText(ledgerContactPhone(l), '联系电话')">
                      <i class="ti ti-phone"></i>{{ ledgerContactPhone(l) }}<i class="ti ti-copy ledger-copy-icon"></i>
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
.pv-empty { padding: 40px; text-align: center; color: #94a3b8; font-family: var(--font-sans); font-size: 13px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.pv-empty i { font-size: 32px; color: #cbd5e1; }
.pv-empty p { margin: 0; }
.pv-muted { color: #cbd5e1; }

.ledger-list {
  width: 45%;
  min-width: 0;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  background: rgba(255,255,255,.7);
  backdrop-filter: blur(8px);
  box-shadow: 0 1px 3px rgba(15,23,42,.04);
  overflow: hidden;
}
.ledger-card-scroll { flex: 1; min-height: 0; overflow: auto; padding: 4px; }
.ledger-card-scroll::-webkit-scrollbar { width: 4px; }
.ledger-card-scroll::-webkit-scrollbar-thumb { border-radius: 999px; background: #cbd5e1; }
.ledger-card-list { display: flex; flex-direction: column; gap: 4px; }

/* Address cards */
.ledger-card {
  position: relative;
  border: 1px solid rgba(148,163,184,.35);
  border-left-width: 4px;
  border-radius: 12px;
  background: rgba(255,255,255,.4);
  padding: 11px 15px;
  cursor: pointer;
  box-shadow: none;
  transition: all .2s ease;
}
.ledger-card::before { display: none; }
.ledger-card.has-debt { border-color: #e2e8f0; border-left-color: #e11d48; }
.ledger-card.has-credit { border-color: #e2e8f0; border-left-color: var(--pm-color-primary); }
.ledger-card.has-neutral { border-color: #e2e8f0; border-left-color: #94a3b8; }
.ledger-card:hover {
  border-top-color: rgba(37,99,235,.3);
  border-right-color: rgba(37,99,235,.3);
  border-bottom-color: rgba(37,99,235,.3);
  background: rgba(255,255,255,.7);
  box-shadow: 0 4px 12px rgba(15, 23, 42, .08);
}
.ledger-card.selected {
  border-top-color: rgba(37,99,235,.2);
  border-right-color: rgba(37,99,235,.2);
  border-bottom-color: rgba(37,99,235,.2);
  background: rgba(37,99,235,.05);
  box-shadow: 0 0 0 2px rgba(37,99,235,.1), 0 4px 12px rgba(15, 23, 42, .06);
}
.ledger-card.archived { opacity: .55; filter: grayscale(.15); }

.ledger-card-inner { display: block; }
.ledger-card-main { flex: 1; min-width: 0; }
.ledger-card-top { display: flex; align-items: flex-start; gap: 12px; position: relative; padding-right: 132px; }
.ledger-card-title-wrap { min-width: 0; flex: 1; }
.ledger-card-title {
  display: -webkit-box;
  overflow: hidden;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 15px;
  line-height: 1.42;
  font-weight: 700;
  color: #14243b;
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
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
  color: #8390a2;
  flex-wrap: wrap;
}
.ledger-card-customer i { flex-shrink: 0; font-size: 12px; color: #94a3b8; }
.ledger-card-customer span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ledger-card-customer .ledger-type-pill { margin-left: 3px; }
.ledger-card-customer .ledger-status-pill { flex: 0 0 auto; margin-left: 2px; padding: 2px 6px; font-size: 9.5px; }
.ledger-card-customer .ledger-customer-pill { flex: 0 0 auto; padding: 2px 6px; font-size: 9.5px; }

.ledger-card-amount { position: absolute; right: 0; bottom: 1px; width: 120px; min-width: 120px; margin-left: 0; display: flex; flex-direction: column; align-items: flex-end; justify-content: flex-end; gap: 2px; flex-shrink: 0; text-align: right; }
.ledger-card-amount-value { width: 100%; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 19px; line-height: 1.15; font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; color: #172033; letter-spacing: -.02em; text-align: right; }

.ledger-type-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid;
}
.ledger-type-logo i { font-size: 18px; }
.ledger-type-logo.type-company { color: #2563eb; background: #eff6ff; border-color: #bfdbfe; }
.ledger-type-logo.type-individual { color: #047857; background: #ecfdf5; border-color: #a7f3d0; }
.ledger-type-logo.type-retail { color: #b45309; background: #fffbeb; border-color: #fde68a; }

.ledger-type-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  font-family: var(--font-sans);
  font-size: 10px;
  font-weight: 700;
}
.ledger-type-pill.type-company { color: #2563eb; background: #dbeafe; }
.ledger-type-pill.type-individual { color: #047857; background: #d1fae5; }
.ledger-type-pill.type-retail { color: #b45309; background: #fef3c7; }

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
  color: #596a80;
  font-family: var(--font-sans);
  font-size: 11.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ledger-meta-chip i { flex: 0 0 auto; font-size: 12px; color: #94a3b8; }
button.ledger-meta-chip { cursor: pointer; transition: all .15s ease; }
button.ledger-meta-chip:hover { border-color: transparent; background: transparent; color: #245ba4; }
button.ledger-meta-chip .ledger-copy-icon { margin-left: 2px; font-size: 11px; opacity: .55; }
button.ledger-meta-chip:hover .ledger-copy-icon { color: #2563eb; opacity: 1; }

.ledger-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  padding: 3px 10px;
  border-radius: 999px;
  font-family: var(--font-sans);
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}
.ledger-status-pill span { width: 6px; height: 6px; border-radius: 999px; background: currentColor; }
.ledger-status-pill.active { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
.ledger-status-pill.muted { background: #f1f5f9; color: #64748b; border: 1px solid #e2e8f0; }

.ledger-customer-pill { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px;
                        font-size: 12px; font-weight: 600; white-space: nowrap; }
.ledger-customer-pill.inactive { background: #fef2f2; color: #b91c1c; }
.ledger-customer-pill i { font-size: 12px; }

.ledger-card-contact {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid #edf1f6;
}
.ledger-contact-source {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: 5px;
  background: #eaf2ff;
  color: #315f9b;
  font-size: 10px;
  font-weight: 750;
  white-space: nowrap;
}
.ledger-contact-source i { font-size: 11px; }
.ledger-card-contact.inherited .ledger-contact-source { background: #f1effb; color: #67558e; }
.ledger-contact-values { min-width: 0; display: flex; align-items: center; justify-content: flex-end; gap: 8px; overflow: hidden; }
.ledger-contact-empty { color: #a4afbd; font-size: 11px; white-space: nowrap; }

/* Number utilities (scoped) */
.num { font-variant-numeric: tabular-nums; font-weight: 700; }
.num-debt { color: #e11d48; }
.num-credit { color: #2563eb; }

@media (max-width: 1180px) {
  .ledger-list { width: 100%; min-height: 420px; }
  .ledger-card-top { gap: 12px; padding-right: 108px; }
  .ledger-card-title { flex-basis: 100%; }
  .ledger-card-amount { width: 98px; min-width: 98px; justify-content: flex-end; text-align: right; }
  .ledger-card-amount-value { font-size: 15px; text-align: right; }
}
</style>
