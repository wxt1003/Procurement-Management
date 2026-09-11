<script setup lang="ts">
import { computed } from 'vue'
import type { Component } from 'vue'

// ── Fluent 2 Icons (Microsoft Fluent System Icons) ──────────────────────────
import IconSearchRegular from '~icons/fluent/search-20-regular'
import IconSearchFilled from '~icons/fluent/search-20-filled'
import IconDismissRegular from '~icons/fluent/dismiss-20-regular'
import IconDismissFilled from '~icons/fluent/dismiss-20-filled'
import IconAddRegular from '~icons/fluent/add-20-regular'
import IconAddFilled from '~icons/fluent/add-20-filled'
import IconEditRegular from '~icons/fluent/edit-20-regular'
import IconEditFilled from '~icons/fluent/edit-20-filled'
import IconDeleteRegular from '~icons/fluent/delete-20-regular'
import IconDeleteFilled from '~icons/fluent/delete-20-filled'
import IconSaveRegular from '~icons/fluent/save-20-regular'
import IconSaveFilled from '~icons/fluent/save-20-filled'
import IconFilterRegular from '~icons/fluent/filter-20-regular'
import IconFilterFilled from '~icons/fluent/filter-20-filled'
import IconCheckmarkRegular from '~icons/fluent/checkmark-20-regular'
import IconCheckmarkFilled from '~icons/fluent/checkmark-20-filled'
import IconWarningRegular from '~icons/fluent/warning-20-regular'
import IconWarningFilled from '~icons/fluent/warning-20-filled'
import IconInfoRegular from '~icons/fluent/info-20-regular'
import IconInfoFilled from '~icons/fluent/info-20-filled'
import IconPersonRegular from '~icons/fluent/person-20-regular'
import IconPersonFilled from '~icons/fluent/person-20-filled'
import IconPeopleRegular from '~icons/fluent/people-20-regular'
import IconPeopleFilled from '~icons/fluent/people-20-filled'
import IconTableRegular from '~icons/fluent/table-20-regular'
import IconTableFilled from '~icons/fluent/table-20-filled'
import IconClipboardListRegular from '~icons/fluent/clipboard-task-list-20-regular'
import IconClipboardListFilled from '~icons/fluent/clipboard-task-list-20-filled'
import IconDocumentInvoiceRegular from '~icons/fluent/document-bullet-list-20-regular'
import IconDocumentInvoiceFilled from '~icons/fluent/document-bullet-list-20-filled'
import IconSettingsRegular from '~icons/fluent/settings-20-regular'
import IconSettingsFilled from '~icons/fluent/settings-20-filled'
import IconLockClosedRegular from '~icons/fluent/lock-closed-20-regular'
import IconLockClosedFilled from '~icons/fluent/lock-closed-20-filled'
import IconLockOpenRegular from '~icons/fluent/lock-open-20-regular'
import IconLockOpenFilled from '~icons/fluent/lock-open-20-filled'
import IconCopyRegular from '~icons/fluent/copy-20-regular'
import IconCopyFilled from '~icons/fluent/copy-20-filled'
import IconChevronDownRegular from '~icons/fluent/chevron-down-20-regular'
import IconChevronDownFilled from '~icons/fluent/chevron-down-20-filled'
import IconChevronRightRegular from '~icons/fluent/chevron-right-20-regular'
import IconChevronRightFilled from '~icons/fluent/chevron-right-20-filled'
import IconChevronLeftRegular from '~icons/fluent/chevron-left-20-regular'
import IconChevronLeftFilled from '~icons/fluent/chevron-left-20-filled'
import IconChevronUpRegular from '~icons/fluent/chevron-up-20-regular'
import IconChevronUpFilled from '~icons/fluent/chevron-up-20-filled'
import IconArrowSyncRegular from '~icons/fluent/arrow-sync-20-regular'
import IconArrowSyncFilled from '~icons/fluent/arrow-sync-20-filled'
import IconEyeRegular from '~icons/fluent/eye-20-regular'
import IconEyeFilled from '~icons/fluent/eye-20-filled'
import IconEyeOffRegular from '~icons/fluent/eye-off-20-regular'
import IconEyeOffFilled from '~icons/fluent/eye-off-20-filled'
import IconMoneyRegular from '~icons/fluent/money-20-regular'
import IconMoneyFilled from '~icons/fluent/money-20-filled'
import IconBookRegular from '~icons/fluent/book-20-regular'
import IconBookFilled from '~icons/fluent/book-20-filled'
import IconBookContactsRegular from '~icons/fluent/book-contacts-20-regular'
import IconBookContactsFilled from '~icons/fluent/book-contacts-20-filled'
import IconCalendarRegular from '~icons/fluent/calendar-ltr-20-regular'
import IconCalendarFilled from '~icons/fluent/calendar-ltr-20-filled'
import IconHistoryRegular from '~icons/fluent/history-20-regular'
import IconHistoryFilled from '~icons/fluent/history-20-filled'
import IconLinkRegular from '~icons/fluent/link-20-regular'
import IconLinkFilled from '~icons/fluent/link-20-filled'
import IconReceiptRegular from '~icons/fluent/receipt-20-regular'
import IconReceiptFilled from '~icons/fluent/receipt-20-filled'
import IconArrowEnterLeftRegular from '~icons/fluent/arrow-enter-left-20-regular'
import IconArrowExportRegular from '~icons/fluent/arrow-export-20-regular'
import IconArrowDownloadRegular from '~icons/fluent/arrow-download-20-regular'
import IconArrowUploadRegular from '~icons/fluent/arrow-upload-20-regular'
import IconArrowTrendingRegular from '~icons/fluent/arrow-trending-20-regular'
import IconArrowTrendingDownRegular from '~icons/fluent/arrow-trending-down-20-regular'
import IconArrowUpRightRegular from '~icons/fluent/arrow-up-right-20-regular'
import IconArrowUpRightFilled from '~icons/fluent/arrow-up-right-20-filled'
import IconArrowDownRightRegular from '~icons/fluent/arrow-down-right-20-regular'
import IconArrowDownRightFilled from '~icons/fluent/arrow-down-right-20-filled'
import IconCheckmarkCircleRegular from '~icons/fluent/checkmark-circle-20-regular'
import IconCheckmarkCircleFilled from '~icons/fluent/checkmark-circle-20-filled'
import IconDismissCircleRegular from '~icons/fluent/dismiss-circle-20-regular'
import IconDismissCircleFilled from '~icons/fluent/dismiss-circle-20-filled'
import IconErrorCircleRegular from '~icons/fluent/error-circle-20-regular'
import IconErrorCircleFilled from '~icons/fluent/error-circle-20-filled'
import IconWeatherMoonRegular from '~icons/fluent/weather-moon-20-regular'
import IconWeatherMoonFilled from '~icons/fluent/weather-moon-20-filled'
import IconWeatherSunnyRegular from '~icons/fluent/weather-sunny-20-regular'
import IconWeatherSunnyFilled from '~icons/fluent/weather-sunny-20-filled'
import IconPersonCircleRegular from '~icons/fluent/person-circle-20-regular'
import IconPersonCircleFilled from '~icons/fluent/person-circle-20-filled'
import IconPersonAvailableRegular from '~icons/fluent/person-available-20-regular'
import IconPersonAvailableFilled from '~icons/fluent/person-available-20-filled'
import IconPersonDeleteRegular from '~icons/fluent/person-delete-20-regular'
import IconPersonDeleteFilled from '~icons/fluent/person-delete-20-filled'
import IconPhoneRegular from '~icons/fluent/phone-20-regular'
import IconPhoneFilled from '~icons/fluent/phone-20-filled'
import IconBoxRegular from '~icons/fluent/box-20-regular'
import IconBoxFilled from '~icons/fluent/box-20-filled'
import IconVehicleTruckRegular from '~icons/fluent/vehicle-truck-profile-20-regular'
import IconVehicleTruckFilled from '~icons/fluent/vehicle-truck-profile-20-filled'
import IconBuildingShopRegular from '~icons/fluent/building-shop-20-regular'
import IconBuildingShopFilled from '~icons/fluent/building-shop-20-filled'
import IconBuildingRegular from '~icons/fluent/building-20-regular'
import IconBuildingFilled from '~icons/fluent/building-20-filled'
import IconShoppingBagRegular from '~icons/fluent/shopping-bag-20-regular'
import IconShoppingBagFilled from '~icons/fluent/shopping-bag-20-filled'
import IconPrintRegular from '~icons/fluent/print-20-regular'
import IconPrintFilled from '~icons/fluent/print-20-filled'
import IconMoreHorizontalRegular from '~icons/fluent/more-horizontal-20-regular'
import IconMoreHorizontalFilled from '~icons/fluent/more-horizontal-20-filled'
import IconMoreVerticalRegular from '~icons/fluent/more-vertical-20-regular'
import IconMoreVerticalFilled from '~icons/fluent/more-vertical-20-filled'
import IconSubtractRegular from '~icons/fluent/subtract-20-regular'
import IconSquareRegular from '~icons/fluent/square-20-regular'
import IconSquareFilled from '~icons/fluent/square-20-filled'
import IconSquareMultipleRegular from '~icons/fluent/square-multiple-20-regular'
import IconSquareMultipleFilled from '~icons/fluent/square-multiple-20-filled'
import IconDesktopRegular from '~icons/fluent/desktop-20-regular'
import IconDesktopFilled from '~icons/fluent/desktop-20-filled'
import IconPowerRegular from '~icons/fluent/power-20-regular'
import IconPowerFilled from '~icons/fluent/power-20-filled'
import IconKeyRegular from '~icons/fluent/key-20-regular'
import IconKeyFilled from '~icons/fluent/key-20-filled'
import IconShieldCheckmarkRegular from '~icons/fluent/shield-checkmark-20-regular'
import IconShieldCheckmarkFilled from '~icons/fluent/shield-checkmark-20-filled'
import IconShieldPersonRegular from '~icons/fluent/shield-person-20-regular'
import IconShieldPersonFilled from '~icons/fluent/shield-person-20-filled'
import IconChecklistRegular from '~icons/fluent/tasks-app-20-regular'
import IconChecklistFilled from '~icons/fluent/tasks-app-20-filled'
import IconTagRegular from '~icons/fluent/tag-20-regular'
import IconTagFilled from '~icons/fluent/tag-20-filled'
import IconPaymentRegular from '~icons/fluent/payment-20-regular'
import IconPaymentFilled from '~icons/fluent/payment-20-filled'
import IconDirectionsRegular from '~icons/fluent/directions-20-regular'
import IconDirectionsFilled from '~icons/fluent/directions-20-filled'
import IconCalculatorRegular from '~icons/fluent/calculator-20-regular'
import IconCalculatorFilled from '~icons/fluent/calculator-20-filled'
import IconClockRegular from '~icons/fluent/clock-20-regular'
import IconClockFilled from '~icons/fluent/clock-20-filled'
import IconArrowClockwiseRegular from '~icons/fluent/arrow-clockwise-20-regular'
import IconArrowClockwiseFilled from '~icons/fluent/arrow-clockwise-20-filled'
import IconSparkleRegular from '~icons/fluent/sparkle-20-regular'
import IconSparkleFilled from '~icons/fluent/sparkle-20-filled'
import IconDatabaseRegular from '~icons/fluent/database-20-regular'
import IconDatabaseFilled from '~icons/fluent/database-20-filled'
import IconDocumentTextRegular from '~icons/fluent/document-text-20-regular'
import IconDocumentTextFilled from '~icons/fluent/document-text-20-filled'
import IconPersonSettingsRegular from '~icons/fluent/person-settings-20-regular'
import IconPersonSettingsFilled from '~icons/fluent/person-settings-20-filled'
import IconCalendarCheckmarkRegular from '~icons/fluent/calendar-checkmark-20-regular'
import IconCalendarCheckmarkFilled from '~icons/fluent/calendar-checkmark-20-filled'
import IconCloudArrowUpRegular from '~icons/fluent/cloud-arrow-up-20-regular'
import IconCloudArrowUpFilled from '~icons/fluent/cloud-arrow-up-20-filled'
import IconStarRegular from '~icons/fluent/star-20-regular'
import IconStarFilled from '~icons/fluent/star-20-filled'
import IconQuestionCircleRegular from '~icons/fluent/question-circle-20-regular'
import IconQuestionCircleFilled from '~icons/fluent/question-circle-20-filled'
import IconColorRegular from '~icons/fluent/color-20-regular'
import IconColorFilled from '~icons/fluent/color-20-filled'
import IconGridRegular from '~icons/fluent/grid-20-regular'
import IconGridFilled from '~icons/fluent/grid-20-filled'
import IconCartRegular from '~icons/fluent/cart-20-regular'
import IconCartFilled from '~icons/fluent/cart-20-filled'
import IconArrowImportRegular from '~icons/fluent/arrow-import-20-regular'
import IconArrowImportFilled from '~icons/fluent/arrow-import-20-filled'
import IconPeopleCommunityRegular from '~icons/fluent/people-community-20-regular'
import IconPeopleCommunityFilled from '~icons/fluent/people-community-20-filled'
import IconImageRegular from '~icons/fluent/image-20-regular'
import IconImageFilled from '~icons/fluent/image-20-filled'
import IconBarcodeScannerRegular from '~icons/fluent/barcode-scanner-20-regular'
import IconBarcodeScannerFilled from '~icons/fluent/barcode-scanner-20-filled'
import IconArrowUndoRegular from '~icons/fluent/arrow-undo-20-regular'
import IconArrowUndoFilled from '~icons/fluent/arrow-undo-20-filled'
import IconLocationRegular from '~icons/fluent/location-20-regular'
import IconLocationFilled from '~icons/fluent/location-20-filled'
import IconNoteRegular from '~icons/fluent/note-20-regular'
import IconNoteFilled from '~icons/fluent/note-20-filled'
import IconDocumentTableRegular from '~icons/fluent/document-table-20-regular'
import IconDocumentTableFilled from '~icons/fluent/document-table-20-filled'
import IconFilterDismissRegular from '~icons/fluent/filter-dismiss-20-regular'
import IconFilterDismissFilled from '~icons/fluent/filter-dismiss-20-filled'
import IconRulerRegular from '~icons/fluent/ruler-20-regular'
import IconRulerFilled from '~icons/fluent/ruler-20-filled'
import IconWalletRegular from '~icons/fluent/wallet-20-regular'
import IconWalletFilled from '~icons/fluent/wallet-20-filled'
import IconPersonAddRegular from '~icons/fluent/person-add-20-regular'
import IconPersonAddFilled from '~icons/fluent/person-add-20-filled'
import IconArchiveRegular from '~icons/fluent/archive-20-regular'
import IconArchiveFilled from '~icons/fluent/archive-20-filled'
import IconArrowSortRegular from '~icons/fluent/arrow-sort-20-regular'
import IconArrowSortFilled from '~icons/fluent/arrow-sort-20-filled'
import IconArrowSwapRegular from '~icons/fluent/arrow-swap-20-regular'
import IconArrowSwapFilled from '~icons/fluent/arrow-swap-20-filled'
import IconFlashRegular from '~icons/fluent/flash-20-regular'
import IconFlashFilled from '~icons/fluent/flash-20-filled'
import IconDocumentPdfRegular from '~icons/fluent/document-pdf-20-regular'
import IconDocumentPdfFilled from '~icons/fluent/document-pdf-20-filled'
import IconCodeRegular from '~icons/fluent/code-20-regular'
import IconCodeFilled from '~icons/fluent/code-20-filled'
import IconBoxDismissRegular from '~icons/fluent/box-dismiss-20-regular'
import IconBoxDismissFilled from '~icons/fluent/box-dismiss-20-filled'
import IconArrowRightRegular from '~icons/fluent/arrow-right-20-regular'
import IconArrowRightFilled from '~icons/fluent/arrow-right-20-filled'
import IconPersonTagRegular from '~icons/fluent/person-tag-20-regular'
import IconPersonTagFilled from '~icons/fluent/person-tag-20-filled'
import IconDataTrendingRegular from '~icons/fluent/data-trending-20-regular'
import IconDataTrendingFilled from '~icons/fluent/data-trending-20-filled'
import IconDataPieRegular from '~icons/fluent/data-pie-20-regular'
import IconDataPieFilled from '~icons/fluent/data-pie-20-filled'
import IconScalesRegular from '~icons/fluent/scales-20-regular'
import IconScalesFilled from '~icons/fluent/scales-20-filled'
import IconShieldLockRegular from '~icons/fluent/shield-lock-20-regular'
import IconShieldLockFilled from '~icons/fluent/shield-lock-20-filled'
import IconCoinMultipleRegular from '~icons/fluent/coin-multiple-20-regular'
import IconCoinMultipleFilled from '~icons/fluent/coin-multiple-20-filled'
import IconBookCoinsRegular from '~icons/fluent/book-coins-20-regular'
import IconBookCoinsFilled from '~icons/fluent/book-coins-20-filled'
import IconChatMultipleRegular from '~icons/fluent/chat-multiple-20-regular'
import IconChatMultipleFilled from '~icons/fluent/chat-multiple-20-filled'
import IconQrCodeRegular from '~icons/fluent/qr-code-20-regular'
import IconQrCodeFilled from '~icons/fluent/qr-code-20-filled'
import IconScanRegular from '~icons/fluent/scan-20-regular'
import IconScanFilled from '~icons/fluent/scan-20-filled'
import IconBuildingBankRegular from '~icons/fluent/building-bank-20-regular'
import IconBuildingBankFilled from '~icons/fluent/building-bank-20-filled'

interface IconPair {
  regular: Component
  filled: Component
}

const ICON_MAP: Record<string, IconPair> = {
  // Common UI actions & symbols
  search: { regular: IconSearchRegular, filled: IconSearchFilled },
  dismiss: { regular: IconDismissRegular, filled: IconDismissFilled },
  close: { regular: IconDismissRegular, filled: IconDismissFilled },
  x: { regular: IconDismissRegular, filled: IconDismissFilled },
  add: { regular: IconAddRegular, filled: IconAddFilled },
  plus: { regular: IconAddRegular, filled: IconAddFilled },
  edit: { regular: IconEditRegular, filled: IconEditFilled },
  pencil: { regular: IconEditRegular, filled: IconEditFilled },
  delete: { regular: IconDeleteRegular, filled: IconDeleteFilled },
  trash: { regular: IconDeleteRegular, filled: IconDeleteFilled },
  save: { regular: IconSaveRegular, filled: IconSaveFilled },
  'device-floppy': { regular: IconSaveRegular, filled: IconSaveFilled },
  filter: { regular: IconFilterRegular, filled: IconFilterFilled },
  checkmark: { regular: IconCheckmarkRegular, filled: IconCheckmarkFilled },
  check: { regular: IconCheckmarkRegular, filled: IconCheckmarkFilled },
  warning: { regular: IconWarningRegular, filled: IconWarningFilled },
  alert: { regular: IconWarningRegular, filled: IconWarningFilled },
  'alert-triangle': { regular: IconWarningRegular, filled: IconWarningFilled },
  info: { regular: IconInfoRegular, filled: IconInfoFilled },
  'info-circle': { regular: IconInfoRegular, filled: IconInfoFilled },
  person: { regular: IconPersonRegular, filled: IconPersonFilled },
  user: { regular: IconPersonRegular, filled: IconPersonFilled },
  people: { regular: IconPeopleRegular, filled: IconPeopleFilled },
  users: { regular: IconPeopleRegular, filled: IconPeopleFilled },
  table: { regular: IconTableRegular, filled: IconTableFilled },
  'table-options': { regular: IconTableRegular, filled: IconTableFilled },
  'clipboard-list': { regular: IconClipboardListRegular, filled: IconClipboardListFilled },
  'list-check': { regular: IconChecklistRegular, filled: IconChecklistFilled },
  checklist: { regular: IconChecklistRegular, filled: IconChecklistFilled },
  todo: { regular: IconChecklistRegular, filled: IconChecklistFilled },
  tasks: { regular: IconChecklistRegular, filled: IconChecklistFilled },
  'document-invoice': { regular: IconDocumentInvoiceRegular, filled: IconDocumentInvoiceFilled },
  'file-invoice': { regular: IconDocumentInvoiceRegular, filled: IconDocumentInvoiceFilled },
  settings: { regular: IconSettingsRegular, filled: IconSettingsFilled },
  lock: { regular: IconLockClosedRegular, filled: IconLockClosedFilled },
  'lock-open': { regular: IconLockOpenRegular, filled: IconLockOpenFilled },
  copy: { regular: IconCopyRegular, filled: IconCopyFilled },
  'chevron-down': { regular: IconChevronDownRegular, filled: IconChevronDownFilled },
  'chevron-right': { regular: IconChevronRightRegular, filled: IconChevronRightFilled },
  'chevron-left': { regular: IconChevronLeftRegular, filled: IconChevronLeftFilled },
  'chevron-up': { regular: IconChevronUpRegular, filled: IconChevronUpFilled },
  sync: { regular: IconArrowSyncRegular, filled: IconArrowSyncFilled },
  refresh: { regular: IconArrowSyncRegular, filled: IconArrowSyncFilled },
  'loader-2': { regular: IconArrowSyncRegular, filled: IconArrowSyncFilled },
  eye: { regular: IconEyeRegular, filled: IconEyeFilled },
  'eye-off': { regular: IconEyeOffRegular, filled: IconEyeOffFilled },
  'eye-hide': { regular: IconEyeOffRegular, filled: IconEyeOffFilled },
  money: { regular: IconMoneyRegular, filled: IconMoneyFilled },
  cash: { regular: IconMoneyRegular, filled: IconMoneyFilled },
  coins: { regular: IconCoinMultipleRegular, filled: IconCoinMultipleFilled },
  'coin-multiple': { regular: IconCoinMultipleRegular, filled: IconCoinMultipleFilled },
  book: { regular: IconBookRegular, filled: IconBookFilled },
  'book-2': { regular: IconBookContactsRegular, filled: IconBookContactsFilled },
  'book-coins': { regular: IconBookCoinsRegular, filled: IconBookCoinsFilled },
  calendar: { regular: IconCalendarRegular, filled: IconCalendarFilled },
  'calendar-event': { regular: IconCalendarRegular, filled: IconCalendarFilled },
  history: { regular: IconHistoryRegular, filled: IconHistoryFilled },
  link: { regular: IconLinkRegular, filled: IconLinkFilled },
  receipt: { regular: IconReceiptRegular, filled: IconReceiptFilled },
  export: { regular: IconArrowExportRegular, filled: IconArrowExportRegular },
  download: { regular: IconArrowDownloadRegular, filled: IconArrowDownloadRegular },
  upload: { regular: IconArrowUploadRegular, filled: IconArrowUploadRegular },
  'arrow-download': { regular: IconArrowDownloadRegular, filled: IconArrowDownloadRegular },
  'arrow-upload': { regular: IconArrowUploadRegular, filled: IconArrowUploadRegular },
  'arrow-export': { regular: IconArrowExportRegular, filled: IconArrowExportRegular },
  'arrow-import': { regular: IconArrowImportRegular, filled: IconArrowImportFilled },
  'trending-up': { regular: IconArrowTrendingRegular, filled: IconArrowTrendingRegular },
  'trending-down': { regular: IconArrowTrendingDownRegular, filled: IconArrowTrendingDownRegular },
  'arrow-up-right': { regular: IconArrowUpRightRegular, filled: IconArrowUpRightFilled },
  'arrow-down-right': { regular: IconArrowDownRightRegular, filled: IconArrowDownRightFilled },
  'arrow-up': { regular: IconArrowTrendingRegular, filled: IconArrowTrendingRegular },
  'arrow-down': { regular: IconArrowTrendingDownRegular, filled: IconArrowTrendingDownRegular },
  'checkmark-circle': { regular: IconCheckmarkCircleRegular, filled: IconCheckmarkCircleFilled },
  'circle-check': { regular: IconCheckmarkCircleRegular, filled: IconCheckmarkCircleFilled },
  'dismiss-circle': { regular: IconDismissCircleRegular, filled: IconDismissCircleFilled },
  'alert-circle': { regular: IconErrorCircleRegular, filled: IconErrorCircleFilled },
  'error-circle': { regular: IconErrorCircleRegular, filled: IconErrorCircleFilled },
  moon: { regular: IconWeatherMoonRegular, filled: IconWeatherMoonFilled },
  sun: { regular: IconWeatherSunnyRegular, filled: IconWeatherSunnyFilled },
  'user-check': { regular: IconPersonAvailableRegular, filled: IconPersonAvailableFilled },
  'user-off': { regular: IconPersonDeleteRegular, filled: IconPersonDeleteFilled },
  'person-circle': { regular: IconPersonCircleRegular, filled: IconPersonCircleFilled },
  phone: { regular: IconPhoneRegular, filled: IconPhoneFilled },
  box: { regular: IconBoxRegular, filled: IconBoxFilled },
  package: { regular: IconBoxRegular, filled: IconBoxFilled },
  truck: { regular: IconVehicleTruckRegular, filled: IconVehicleTruckFilled },
  'vehicle-truck': { regular: IconVehicleTruckRegular, filled: IconVehicleTruckFilled },
  chart: { regular: IconDataTrendingRegular, filled: IconDataTrendingFilled },
  'chart-bar': { regular: IconDataTrendingRegular, filled: IconDataTrendingFilled },
  'chart-pie': { regular: IconDataPieRegular, filled: IconDataPieFilled },
  'data-pie': { regular: IconDataPieRegular, filled: IconDataPieFilled },
  scale: { regular: IconScalesRegular, filled: IconScalesFilled },
  scales: { regular: IconScalesRegular, filled: IconScalesFilled },
  shop: { regular: IconBuildingShopRegular, filled: IconBuildingShopFilled },
  building: { regular: IconBuildingRegular, filled: IconBuildingFilled },
  bag: { regular: IconShoppingBagRegular, filled: IconShoppingBagFilled },
  print: { regular: IconPrintRegular, filled: IconPrintFilled },
  'more-horizontal': { regular: IconMoreHorizontalRegular, filled: IconMoreHorizontalFilled },
  'dots': { regular: IconMoreHorizontalRegular, filled: IconMoreHorizontalFilled },
  'more-vertical': { regular: IconMoreVerticalRegular, filled: IconMoreVerticalFilled },
  'dots-vertical': { regular: IconMoreVerticalRegular, filled: IconMoreVerticalFilled },
  subtract: { regular: IconSubtractRegular, filled: IconSubtractRegular },
  minus: { regular: IconSubtractRegular, filled: IconSubtractRegular },
  square: { regular: IconSquareRegular, filled: IconSquareFilled },
  'square-multiple': { regular: IconSquareMultipleRegular, filled: IconSquareMultipleFilled },
  desktop: { regular: IconDesktopRegular, filled: IconDesktopFilled },
  power: { regular: IconPowerRegular, filled: IconPowerFilled },
  'logout': { regular: IconArrowEnterLeftRegular, filled: IconArrowEnterLeftRegular },
  key: { regular: IconKeyRegular, filled: IconKeyFilled },
  shield: { regular: IconShieldCheckmarkRegular, filled: IconShieldCheckmarkFilled },
  'shield-person': { regular: IconShieldPersonRegular, filled: IconShieldPersonFilled },
  tag: { regular: IconTagRegular, filled: IconTagFilled },
  payment: { regular: IconPaymentRegular, filled: IconPaymentFilled },
  signpost: { regular: IconDirectionsRegular, filled: IconDirectionsFilled },
  calculator: { regular: IconCalculatorRegular, filled: IconCalculatorFilled },
  clock: { regular: IconClockRegular, filled: IconClockFilled },
  'arrow-clockwise': { regular: IconArrowClockwiseRegular, filled: IconArrowClockwiseFilled },
  database: { regular: IconDatabaseRegular, filled: IconDatabaseFilled },
  'building-store': { regular: IconBuildingShopRegular, filled: IconBuildingShopFilled },
  'calendar-check': { regular: IconCalendarCheckmarkRegular, filled: IconCalendarCheckmarkFilled },
  'file-description': { regular: IconDocumentTextRegular, filled: IconDocumentTextFilled },
  'document-text': { regular: IconDocumentTextRegular, filled: IconDocumentTextFilled },
  'user-cog': { regular: IconPersonSettingsRegular, filled: IconPersonSettingsFilled },
  'person-settings': { regular: IconPersonSettingsRegular, filled: IconPersonSettingsFilled },
  'cloud-upload': { regular: IconCloudArrowUpRegular, filled: IconCloudArrowUpFilled },
  'layers-intersect': { regular: IconSquareMultipleRegular, filled: IconSquareMultipleFilled },
  sparkle: { regular: IconSparkleRegular, filled: IconSparkleFilled },
  sparkles: { regular: IconSparkleRegular, filled: IconSparkleFilled },
  star: { regular: IconStarRegular, filled: IconStarFilled },
  help: { regular: IconQuestionCircleRegular, filled: IconQuestionCircleFilled },
  question: { regular: IconQuestionCircleRegular, filled: IconQuestionCircleFilled },
  palette: { regular: IconColorRegular, filled: IconColorFilled },
  'layout-grid': { regular: IconGridRegular, filled: IconGridFilled },
  grid: { regular: IconGridRegular, filled: IconGridFilled },
  cart: { regular: IconCartRegular, filled: IconCartFilled },
  'shopping-cart': { regular: IconCartRegular, filled: IconCartFilled },
  import: { regular: IconArrowImportRegular, filled: IconArrowImportFilled },
  'file-import': { regular: IconArrowImportRegular, filled: IconArrowImportFilled },
  'file-export': { regular: IconArrowExportRegular, filled: IconArrowExportRegular },
  'building-community': { regular: IconPeopleCommunityRegular, filled: IconPeopleCommunityFilled },
  'users-group': { regular: IconPeopleCommunityRegular, filled: IconPeopleCommunityFilled },
  'calendar-dollar': { regular: IconCalendarRegular, filled: IconCalendarFilled },
  image: { regular: IconImageRegular, filled: IconImageFilled },
  photo: { regular: IconImageRegular, filled: IconImageFilled },
  barcode: { regular: IconBarcodeScannerRegular, filled: IconBarcodeScannerFilled },
  'barcode-scanner': { regular: IconBarcodeScannerRegular, filled: IconBarcodeScannerFilled },
  'arrow-undo': { regular: IconArrowUndoRegular, filled: IconArrowUndoFilled },
  'arrow-back-up': { regular: IconArrowUndoRegular, filled: IconArrowUndoFilled },
  'receipt-refund': { regular: IconArrowUndoRegular, filled: IconArrowUndoFilled },
  location: { regular: IconLocationRegular, filled: IconLocationFilled },
  'map-pin': { regular: IconLocationRegular, filled: IconLocationFilled },
  note: { regular: IconNoteRegular, filled: IconNoteFilled },
  notes: { regular: IconNoteRegular, filled: IconNoteFilled },
  'file-text': { regular: IconDocumentTextRegular, filled: IconDocumentTextFilled },
  'document-table': { regular: IconDocumentTableRegular, filled: IconDocumentTableFilled },
  'file-spreadsheet': { regular: IconDocumentTableRegular, filled: IconDocumentTableFilled },
  'filter-dismiss': { regular: IconFilterDismissRegular, filled: IconFilterDismissFilled },
  'filter-off': { regular: IconFilterDismissRegular, filled: IconFilterDismissFilled },
  'search-off': { regular: IconFilterDismissRegular, filled: IconFilterDismissFilled },
  ruler: { regular: IconRulerRegular, filled: IconRulerFilled },
  'ruler-measure': { regular: IconRulerRegular, filled: IconRulerFilled },
  wallet: { regular: IconWalletRegular, filled: IconWalletFilled },
  chat: { regular: IconChatMultipleRegular, filled: IconChatMultipleFilled },
  wechat: { regular: IconChatMultipleRegular, filled: IconChatMultipleFilled },
  'chat-multiple': { regular: IconChatMultipleRegular, filled: IconChatMultipleFilled },
  scan: { regular: IconScanRegular, filled: IconScanFilled },
  alipay: { regular: IconQrCodeRegular, filled: IconQrCodeFilled },
  'qr-code': { regular: IconQrCodeRegular, filled: IconQrCodeFilled },
  qrcode: { regular: IconQrCodeRegular, filled: IconQrCodeFilled },
  bank: { regular: IconBuildingBankRegular, filled: IconBuildingBankFilled },
  'building-bank': { regular: IconBuildingBankRegular, filled: IconBuildingBankFilled },
  'credit-card': { regular: IconPaymentRegular, filled: IconPaymentFilled },
  'credit-card-check': { regular: IconPaymentRegular, filled: IconPaymentFilled },
  'person-add': { regular: IconPersonAddRegular, filled: IconPersonAddFilled },
  'user-plus': { regular: IconPersonAddRegular, filled: IconPersonAddFilled },
  'user-edit': { regular: IconPersonSettingsRegular, filled: IconPersonSettingsFilled },
  archive: { regular: IconArchiveRegular, filled: IconArchiveFilled },
  'arrow-swap': { regular: IconArrowSwapRegular, filled: IconArrowSwapFilled },
  'arrow-sort': { regular: IconArrowSortRegular, filled: IconArrowSortFilled },
  'switch-horizontal': { regular: IconArrowSwapRegular, filled: IconArrowSwapFilled },
  'lock-plus': { regular: IconLockClosedRegular, filled: IconLockClosedFilled },
  flash: { regular: IconFlashRegular, filled: IconFlashFilled },
  bolt: { regular: IconFlashRegular, filled: IconFlashFilled },
  pdf: { regular: IconDocumentPdfRegular, filled: IconDocumentPdfFilled },
  'document-pdf': { regular: IconDocumentPdfRegular, filled: IconDocumentPdfFilled },
  'file-type-pdf': { regular: IconDocumentPdfRegular, filled: IconDocumentPdfFilled },
  'file-pdf': { regular: IconDocumentPdfRegular, filled: IconDocumentPdfFilled },
  code: { regular: IconCodeRegular, filled: IconCodeFilled },
  html: { regular: IconCodeRegular, filled: IconCodeFilled },
  'brand-html5': { regular: IconCodeRegular, filled: IconCodeFilled },
  'box-dismiss': { regular: IconBoxDismissRegular, filled: IconBoxDismissFilled },
  'package-off': { regular: IconBoxDismissRegular, filled: IconBoxDismissFilled },
  'report-money': { regular: IconMoneyRegular, filled: IconMoneyFilled },
  'currency-yen': { regular: IconMoneyRegular, filled: IconMoneyFilled },
  'file-excel': { regular: IconDocumentTableRegular, filled: IconDocumentTableFilled },
  'photo-down': { regular: IconImageRegular, filled: IconImageFilled },
  'arrow-right': { regular: IconArrowRightRegular, filled: IconArrowRightFilled },
  'person-tag': { regular: IconPersonTagRegular, filled: IconPersonTagFilled },
  id: { regular: IconPersonTagRegular, filled: IconPersonTagFilled },
  'chart-dots': { regular: IconDataTrendingRegular, filled: IconDataTrendingFilled },
  'shield-lock': { regular: IconShieldLockRegular, filled: IconShieldLockFilled },
  'add-circle': { regular: IconAddRegular, filled: IconAddFilled },
  call: { regular: IconPhoneRegular, filled: IconPhoneFilled },
  'rotate-2': { regular: IconArrowClockwiseRegular, filled: IconArrowClockwiseFilled },
}

const props = withDefaults(defineProps<{
  name: string
  filled?: boolean
  size?: number | string
  class?: any
}>(), {
  filled: false,
  size: 20,
})

// Normalize name string: supports 'ti ti-search', 'ti-search', 'pi pi-search', 'search', 'fluent:search'
const normalizedName = computed(() => {
  if (!props.name) return ''
  let n = props.name.trim()
  if (n.startsWith('ti ti-')) n = n.slice(6)
  else if (n.startsWith('ti-')) n = n.slice(3)
  else if (n.startsWith('pi pi-')) n = n.slice(6)
  else if (n.startsWith('pi-')) n = n.slice(3)
  else if (n.startsWith('fluent:')) n = n.slice(7)
  // strip potential -20-regular / -20-filled suffixes if provided
  n = n.replace(/-\d{2}-(regular|filled)$/, '')
  return n.toLowerCase()
})

const iconComponent = computed<Component | null>(() => {
  const pair = ICON_MAP[normalizedName.value]
  if (!pair) return null
  return props.filled ? pair.filled : pair.regular
})

const computedStyle = computed(() => {
  const s = props.size
  if (!s) return undefined
  const sizeVal = typeof s === 'number' ? `${s}px` : s
  return {
    width: sizeVal,
    height: sizeVal,
    fontSize: sizeVal,
  }
})
</script>

<template>
  <component
    :is="iconComponent"
    v-if="iconComponent"
    class="fui-icon"
    :class="props.class"
    :style="computedStyle"
    aria-hidden="true"
  />
  <i
    v-else
    :class="[props.name, props.class]"
    :style="computedStyle"
    aria-hidden="true"
  />
</template>

<style scoped>
.fui-icon {
  display: inline-block;
  vertical-align: middle;
  flex-shrink: 0;
  line-height: 1;
  fill: currentColor;
  color: inherit;
}
</style>
