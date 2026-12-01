/**
 * 图标名 → Fluent 2 图标组件（unplugin-icons 按需打包）。
 *
 * 每个图标只有一个名字。以前同一个图标有好几个别名（trash / delete、plus / add、
 * ti-* / pi-* 前缀…），调用处各写各的；不在表里的名字会退化成一个空的 <i>，页面上就是空白。
 * 现在 FluentIcon 的 name 是 IconName 类型，写错、写别名都过不了类型检查。
 * 新图标：在下面加一行，名字取 Fluent 的图标名（去掉 -20-regular）。
 */
import type { Component } from 'vue'

import IconAddFilled from '~icons/fluent/add-20-filled'
import IconAddRegular from '~icons/fluent/add-20-regular'
import IconAlertFilled from '~icons/fluent/alert-20-filled'
import IconAlertRegular from '~icons/fluent/alert-20-regular'
import IconArchiveFilled from '~icons/fluent/archive-20-filled'
import IconArchiveRegular from '~icons/fluent/archive-20-regular'
import IconArrowClockwiseFilled from '~icons/fluent/arrow-clockwise-20-filled'
import IconArrowClockwiseRegular from '~icons/fluent/arrow-clockwise-20-regular'
import IconArrowDownloadRegular from '~icons/fluent/arrow-download-20-regular'
import IconArrowDownRightFilled from '~icons/fluent/arrow-down-right-20-filled'
import IconArrowDownRightRegular from '~icons/fluent/arrow-down-right-20-regular'
import IconArrowEnterLeftRegular from '~icons/fluent/arrow-enter-left-20-regular'
import IconArrowExportRegular from '~icons/fluent/arrow-export-20-regular'
import IconArrowImportFilled from '~icons/fluent/arrow-import-20-filled'
import IconArrowImportRegular from '~icons/fluent/arrow-import-20-regular'
import IconArrowLeftFilled from '~icons/fluent/arrow-left-20-filled'
import IconArrowLeftRegular from '~icons/fluent/arrow-left-20-regular'
import IconArrowRightFilled from '~icons/fluent/arrow-right-20-filled'
import IconArrowRightRegular from '~icons/fluent/arrow-right-20-regular'
import IconArrowSortFilled from '~icons/fluent/arrow-sort-20-filled'
import IconArrowSortRegular from '~icons/fluent/arrow-sort-20-regular'
import IconArrowSwapFilled from '~icons/fluent/arrow-swap-20-filled'
import IconArrowSwapRegular from '~icons/fluent/arrow-swap-20-regular'
import IconArrowSyncFilled from '~icons/fluent/arrow-sync-20-filled'
import IconArrowSyncRegular from '~icons/fluent/arrow-sync-20-regular'
import IconArrowTrendingDownRegular from '~icons/fluent/arrow-trending-down-20-regular'
import IconArrowTrendingRegular from '~icons/fluent/arrow-trending-20-regular'
import IconArrowUndoFilled from '~icons/fluent/arrow-undo-20-filled'
import IconArrowUndoRegular from '~icons/fluent/arrow-undo-20-regular'
import IconArrowUploadRegular from '~icons/fluent/arrow-upload-20-regular'
import IconArrowUpRightFilled from '~icons/fluent/arrow-up-right-20-filled'
import IconArrowUpRightRegular from '~icons/fluent/arrow-up-right-20-regular'
import IconBarcodeScannerFilled from '~icons/fluent/barcode-scanner-20-filled'
import IconBarcodeScannerRegular from '~icons/fluent/barcode-scanner-20-regular'
import IconBookCoinsFilled from '~icons/fluent/book-coins-20-filled'
import IconBookCoinsRegular from '~icons/fluent/book-coins-20-regular'
import IconBookContactsFilled from '~icons/fluent/book-contacts-20-filled'
import IconBookContactsRegular from '~icons/fluent/book-contacts-20-regular'
import IconBookFilled from '~icons/fluent/book-20-filled'
import IconBookRegular from '~icons/fluent/book-20-regular'
import IconBoxDismissFilled from '~icons/fluent/box-dismiss-20-filled'
import IconBoxDismissRegular from '~icons/fluent/box-dismiss-20-regular'
import IconBoxFilled from '~icons/fluent/box-20-filled'
import IconBoxRegular from '~icons/fluent/box-20-regular'
import IconBuildingBankFilled from '~icons/fluent/building-bank-20-filled'
import IconBuildingBankRegular from '~icons/fluent/building-bank-20-regular'
import IconBuildingFilled from '~icons/fluent/building-20-filled'
import IconBuildingRegular from '~icons/fluent/building-20-regular'
import IconBuildingShopFilled from '~icons/fluent/building-shop-20-filled'
import IconBuildingShopRegular from '~icons/fluent/building-shop-20-regular'
import IconCalculatorFilled from '~icons/fluent/calculator-20-filled'
import IconCalculatorRegular from '~icons/fluent/calculator-20-regular'
import IconCalendarCheckmarkFilled from '~icons/fluent/calendar-checkmark-20-filled'
import IconCalendarCheckmarkRegular from '~icons/fluent/calendar-checkmark-20-regular'
import IconCalendarDayFilled from '~icons/fluent/calendar-day-20-filled'
import IconCalendarDayRegular from '~icons/fluent/calendar-day-20-regular'
import IconCalendarFilled from '~icons/fluent/calendar-ltr-20-filled'
import IconCalendarRegular from '~icons/fluent/calendar-ltr-20-regular'
import IconCalendarTodayFilled from '~icons/fluent/calendar-today-20-filled'
import IconCalendarTodayRegular from '~icons/fluent/calendar-today-20-regular'
import IconCartFilled from '~icons/fluent/cart-20-filled'
import IconCartRegular from '~icons/fluent/cart-20-regular'
import IconChatMultipleFilled from '~icons/fluent/chat-multiple-20-filled'
import IconChatMultipleRegular from '~icons/fluent/chat-multiple-20-regular'
import IconCheckboxCheckedFilled from '~icons/fluent/checkbox-checked-20-filled'
import IconCheckboxCheckedRegular from '~icons/fluent/checkbox-checked-20-regular'
import IconChecklistFilled from '~icons/fluent/tasks-app-20-filled'
import IconChecklistRegular from '~icons/fluent/tasks-app-20-regular'
import IconCheckmarkCircleFilled from '~icons/fluent/checkmark-circle-20-filled'
import IconCheckmarkCircleRegular from '~icons/fluent/checkmark-circle-20-regular'
import IconCheckmarkFilled from '~icons/fluent/checkmark-20-filled'
import IconCheckmarkRegular from '~icons/fluent/checkmark-20-regular'
import IconChevronDownFilled from '~icons/fluent/chevron-down-20-filled'
import IconChevronDownRegular from '~icons/fluent/chevron-down-20-regular'
import IconChevronLeftFilled from '~icons/fluent/chevron-left-20-filled'
import IconChevronLeftRegular from '~icons/fluent/chevron-left-20-regular'
import IconChevronRightFilled from '~icons/fluent/chevron-right-20-filled'
import IconChevronRightRegular from '~icons/fluent/chevron-right-20-regular'
import IconChevronUpFilled from '~icons/fluent/chevron-up-20-filled'
import IconChevronUpRegular from '~icons/fluent/chevron-up-20-regular'
import IconCircleFilled from '~icons/fluent/circle-20-filled'
import IconCircleHalfFillFilled from '~icons/fluent/circle-half-fill-20-filled'
import IconCircleHalfFillRegular from '~icons/fluent/circle-half-fill-20-regular'
import IconCircleRegular from '~icons/fluent/circle-20-regular'
import IconClipboardListFilled from '~icons/fluent/clipboard-task-list-20-filled'
import IconClipboardListRegular from '~icons/fluent/clipboard-task-list-20-regular'
import IconClockFilled from '~icons/fluent/clock-20-filled'
import IconClockRegular from '~icons/fluent/clock-20-regular'
import IconCloudArrowUpFilled from '~icons/fluent/cloud-arrow-up-20-filled'
import IconCloudArrowUpRegular from '~icons/fluent/cloud-arrow-up-20-regular'
import IconCodeFilled from '~icons/fluent/code-20-filled'
import IconCodeRegular from '~icons/fluent/code-20-regular'
import IconCoinMultipleFilled from '~icons/fluent/coin-multiple-20-filled'
import IconCoinMultipleRegular from '~icons/fluent/coin-multiple-20-regular'
import IconColorFilled from '~icons/fluent/color-20-filled'
import IconColorRegular from '~icons/fluent/color-20-regular'
import IconCopyFilled from '~icons/fluent/copy-20-filled'
import IconCopyRegular from '~icons/fluent/copy-20-regular'
import IconDarkThemeFilled from '~icons/fluent/dark-theme-20-filled'
import IconDarkThemeRegular from '~icons/fluent/dark-theme-20-regular'
import IconDatabaseFilled from '~icons/fluent/database-20-filled'
import IconDatabaseRegular from '~icons/fluent/database-20-regular'
import IconDataPieFilled from '~icons/fluent/data-pie-20-filled'
import IconDataPieRegular from '~icons/fluent/data-pie-20-regular'
import IconDataTrendingFilled from '~icons/fluent/data-trending-20-filled'
import IconDataTrendingRegular from '~icons/fluent/data-trending-20-regular'
import IconDeleteFilled from '~icons/fluent/delete-20-filled'
import IconDeleteRegular from '~icons/fluent/delete-20-regular'
import IconDesktopFilled from '~icons/fluent/desktop-20-filled'
import IconDesktopRegular from '~icons/fluent/desktop-20-regular'
import IconDirectionsFilled from '~icons/fluent/directions-20-filled'
import IconDirectionsRegular from '~icons/fluent/directions-20-regular'
import IconDismissCircleFilled from '~icons/fluent/dismiss-circle-20-filled'
import IconDismissCircleRegular from '~icons/fluent/dismiss-circle-20-regular'
import IconDismissFilled from '~icons/fluent/dismiss-20-filled'
import IconDismissRegular from '~icons/fluent/dismiss-20-regular'
import IconDocumentInvoiceFilled from '~icons/fluent/document-bullet-list-20-filled'
import IconDocumentInvoiceRegular from '~icons/fluent/document-bullet-list-20-regular'
import IconDocumentPdfFilled from '~icons/fluent/document-pdf-20-filled'
import IconDocumentPdfRegular from '~icons/fluent/document-pdf-20-regular'
import IconDocumentTableFilled from '~icons/fluent/document-table-20-filled'
import IconDocumentTableRegular from '~icons/fluent/document-table-20-regular'
import IconDocumentTextFilled from '~icons/fluent/document-text-20-filled'
import IconDocumentTextRegular from '~icons/fluent/document-text-20-regular'
import IconEditFilled from '~icons/fluent/edit-20-filled'
import IconEditRegular from '~icons/fluent/edit-20-regular'
import IconErrorCircleFilled from '~icons/fluent/error-circle-20-filled'
import IconErrorCircleRegular from '~icons/fluent/error-circle-20-regular'
import IconEyeFilled from '~icons/fluent/eye-20-filled'
import IconEyeOffFilled from '~icons/fluent/eye-off-20-filled'
import IconEyeOffRegular from '~icons/fluent/eye-off-20-regular'
import IconEyeRegular from '~icons/fluent/eye-20-regular'
import IconFilterDismissFilled from '~icons/fluent/filter-dismiss-20-filled'
import IconFilterDismissRegular from '~icons/fluent/filter-dismiss-20-regular'
import IconFilterFilled from '~icons/fluent/filter-20-filled'
import IconFilterRegular from '~icons/fluent/filter-20-regular'
import IconFlashFilled from '~icons/fluent/flash-20-filled'
import IconFlashRegular from '~icons/fluent/flash-20-regular'
import IconFolderFilled from '~icons/fluent/folder-20-filled'
import IconFolderOpenFilled from '~icons/fluent/folder-open-20-filled'
import IconFolderOpenRegular from '~icons/fluent/folder-open-20-regular'
import IconFolderRegular from '~icons/fluent/folder-20-regular'
import IconGridFilled from '~icons/fluent/grid-20-filled'
import IconGridRegular from '~icons/fluent/grid-20-regular'
import IconHistoryFilled from '~icons/fluent/history-20-filled'
import IconHistoryRegular from '~icons/fluent/history-20-regular'
import IconImageFilled from '~icons/fluent/image-20-filled'
import IconImageRegular from '~icons/fluent/image-20-regular'
import IconInfoFilled from '~icons/fluent/info-20-filled'
import IconInfoRegular from '~icons/fluent/info-20-regular'
import IconKeyFilled from '~icons/fluent/key-20-filled'
import IconKeyRegular from '~icons/fluent/key-20-regular'
import IconLinkFilled from '~icons/fluent/link-20-filled'
import IconLinkRegular from '~icons/fluent/link-20-regular'
import IconListFilled from '~icons/fluent/list-20-filled'
import IconListRegular from '~icons/fluent/list-20-regular'
import IconLocationFilled from '~icons/fluent/location-20-filled'
import IconLocationRegular from '~icons/fluent/location-20-regular'
import IconLockClosedFilled from '~icons/fluent/lock-closed-20-filled'
import IconLockClosedRegular from '~icons/fluent/lock-closed-20-regular'
import IconLockOpenFilled from '~icons/fluent/lock-open-20-filled'
import IconLockOpenRegular from '~icons/fluent/lock-open-20-regular'
import IconMoneyFilled from '~icons/fluent/money-20-filled'
import IconMoneyRegular from '~icons/fluent/money-20-regular'
import IconMoreHorizontalFilled from '~icons/fluent/more-horizontal-20-filled'
import IconMoreHorizontalRegular from '~icons/fluent/more-horizontal-20-regular'
import IconMoreVerticalFilled from '~icons/fluent/more-vertical-20-filled'
import IconMoreVerticalRegular from '~icons/fluent/more-vertical-20-regular'
import IconNoteFilled from '~icons/fluent/note-20-filled'
import IconNoteRegular from '~icons/fluent/note-20-regular'
import IconPanelLeftFilled from '~icons/fluent/panel-left-20-filled'
import IconPanelLeftRegular from '~icons/fluent/panel-left-20-regular'
import IconPaymentFilled from '~icons/fluent/payment-20-filled'
import IconPaymentRegular from '~icons/fluent/payment-20-regular'
import IconPeopleCommunityFilled from '~icons/fluent/people-community-20-filled'
import IconPeopleCommunityRegular from '~icons/fluent/people-community-20-regular'
import IconPeopleFilled from '~icons/fluent/people-20-filled'
import IconPeopleRegular from '~icons/fluent/people-20-regular'
import IconPersonAddFilled from '~icons/fluent/person-add-20-filled'
import IconPersonAddRegular from '~icons/fluent/person-add-20-regular'
import IconPersonAvailableFilled from '~icons/fluent/person-available-20-filled'
import IconPersonAvailableRegular from '~icons/fluent/person-available-20-regular'
import IconPersonCircleFilled from '~icons/fluent/person-circle-20-filled'
import IconPersonCircleRegular from '~icons/fluent/person-circle-20-regular'
import IconPersonDeleteFilled from '~icons/fluent/person-delete-20-filled'
import IconPersonDeleteRegular from '~icons/fluent/person-delete-20-regular'
import IconPersonFilled from '~icons/fluent/person-20-filled'
import IconPersonRegular from '~icons/fluent/person-20-regular'
import IconPersonSettingsFilled from '~icons/fluent/person-settings-20-filled'
import IconPersonSettingsRegular from '~icons/fluent/person-settings-20-regular'
import IconPersonTagFilled from '~icons/fluent/person-tag-20-filled'
import IconPersonTagRegular from '~icons/fluent/person-tag-20-regular'
import IconPhoneFilled from '~icons/fluent/phone-20-filled'
import IconPhoneRegular from '~icons/fluent/phone-20-regular'
import IconPowerFilled from '~icons/fluent/power-20-filled'
import IconPowerRegular from '~icons/fluent/power-20-regular'
import IconPrintFilled from '~icons/fluent/print-20-filled'
import IconPrintRegular from '~icons/fluent/print-20-regular'
import IconQrCodeFilled from '~icons/fluent/qr-code-20-filled'
import IconQrCodeRegular from '~icons/fluent/qr-code-20-regular'
import IconQuestionCircleFilled from '~icons/fluent/question-circle-20-filled'
import IconQuestionCircleRegular from '~icons/fluent/question-circle-20-regular'
import IconReceiptFilled from '~icons/fluent/receipt-20-filled'
import IconReceiptRegular from '~icons/fluent/receipt-20-regular'
import IconRulerFilled from '~icons/fluent/ruler-20-filled'
import IconRulerRegular from '~icons/fluent/ruler-20-regular'
import IconSaveFilled from '~icons/fluent/save-20-filled'
import IconSaveRegular from '~icons/fluent/save-20-regular'
import IconScalesFilled from '~icons/fluent/scales-20-filled'
import IconScalesRegular from '~icons/fluent/scales-20-regular'
import IconScanFilled from '~icons/fluent/scan-20-filled'
import IconScanRegular from '~icons/fluent/scan-20-regular'
import IconSearchFilled from '~icons/fluent/search-20-filled'
import IconSearchRegular from '~icons/fluent/search-20-regular'
import IconSettingsFilled from '~icons/fluent/settings-20-filled'
import IconSettingsRegular from '~icons/fluent/settings-20-regular'
import IconShieldCheckmarkFilled from '~icons/fluent/shield-checkmark-20-filled'
import IconShieldCheckmarkRegular from '~icons/fluent/shield-checkmark-20-regular'
import IconShieldLockFilled from '~icons/fluent/shield-lock-20-filled'
import IconShieldLockRegular from '~icons/fluent/shield-lock-20-regular'
import IconShieldPersonFilled from '~icons/fluent/shield-person-20-filled'
import IconShieldPersonRegular from '~icons/fluent/shield-person-20-regular'
import IconShoppingBagFilled from '~icons/fluent/shopping-bag-20-filled'
import IconShoppingBagRegular from '~icons/fluent/shopping-bag-20-regular'
import IconSparkleFilled from '~icons/fluent/sparkle-20-filled'
import IconSparkleRegular from '~icons/fluent/sparkle-20-regular'
import IconSquareFilled from '~icons/fluent/square-20-filled'
import IconSquareMultipleFilled from '~icons/fluent/square-multiple-20-filled'
import IconSquareMultipleRegular from '~icons/fluent/square-multiple-20-regular'
import IconSquareRegular from '~icons/fluent/square-20-regular'
import IconStarFilled from '~icons/fluent/star-20-filled'
import IconStarRegular from '~icons/fluent/star-20-regular'
import IconSubtractCircleFilled from '~icons/fluent/subtract-circle-20-filled'
import IconSubtractCircleRegular from '~icons/fluent/subtract-circle-20-regular'
import IconSubtractFilled from '~icons/fluent/subtract-20-filled'
import IconSubtractRegular from '~icons/fluent/subtract-20-regular'
import IconTableFilled from '~icons/fluent/table-20-filled'
import IconTableRegular from '~icons/fluent/table-20-regular'
import IconTagFilled from '~icons/fluent/tag-20-filled'
import IconTagRegular from '~icons/fluent/tag-20-regular'
import IconVehicleTruckFilled from '~icons/fluent/vehicle-truck-profile-20-filled'
import IconVehicleTruckRegular from '~icons/fluent/vehicle-truck-profile-20-regular'
import IconWalletFilled from '~icons/fluent/wallet-20-filled'
import IconWalletRegular from '~icons/fluent/wallet-20-regular'
import IconWarningFilled from '~icons/fluent/warning-20-filled'
import IconWarningRegular from '~icons/fluent/warning-20-regular'
import IconWeatherMoonFilled from '~icons/fluent/weather-moon-20-filled'
import IconWeatherMoonRegular from '~icons/fluent/weather-moon-20-regular'
import IconWeatherSunnyFilled from '~icons/fluent/weather-sunny-20-filled'
import IconWeatherSunnyRegular from '~icons/fluent/weather-sunny-20-regular'

export interface IconPair {
  regular: Component
  filled: Component
}

export const ICONS = {
  add: { regular: IconAddRegular, filled: IconAddFilled },
  alert: { regular: IconAlertRegular, filled: IconAlertFilled },
  archive: { regular: IconArchiveRegular, filled: IconArchiveFilled },
  'arrow-clockwise': { regular: IconArrowClockwiseRegular, filled: IconArrowClockwiseFilled },
  'arrow-down-right': { regular: IconArrowDownRightRegular, filled: IconArrowDownRightFilled },
  'arrow-download': { regular: IconArrowDownloadRegular, filled: IconArrowDownloadRegular },
  'arrow-export': { regular: IconArrowExportRegular, filled: IconArrowExportRegular },
  'arrow-import': { regular: IconArrowImportRegular, filled: IconArrowImportFilled },
  'arrow-left': { regular: IconArrowLeftRegular, filled: IconArrowLeftFilled },
  'arrow-right': { regular: IconArrowRightRegular, filled: IconArrowRightFilled },
  'arrow-sort': { regular: IconArrowSortRegular, filled: IconArrowSortFilled },
  'arrow-swap': { regular: IconArrowSwapRegular, filled: IconArrowSwapFilled },
  'arrow-undo': { regular: IconArrowUndoRegular, filled: IconArrowUndoFilled },
  'arrow-up-right': { regular: IconArrowUpRightRegular, filled: IconArrowUpRightFilled },
  'arrow-upload': { regular: IconArrowUploadRegular, filled: IconArrowUploadRegular },
  bag: { regular: IconShoppingBagRegular, filled: IconShoppingBagFilled },
  barcode: { regular: IconBarcodeScannerRegular, filled: IconBarcodeScannerFilled },
  book: { regular: IconBookRegular, filled: IconBookFilled },
  'book-2': { regular: IconBookContactsRegular, filled: IconBookContactsFilled },
  'book-coins': { regular: IconBookCoinsRegular, filled: IconBookCoinsFilled },
  box: { regular: IconBoxRegular, filled: IconBoxFilled },
  'box-dismiss': { regular: IconBoxDismissRegular, filled: IconBoxDismissFilled },
  building: { regular: IconBuildingRegular, filled: IconBuildingFilled },
  'building-bank': { regular: IconBuildingBankRegular, filled: IconBuildingBankFilled },
  'building-shop': { regular: IconBuildingShopRegular, filled: IconBuildingShopFilled },
  calculator: { regular: IconCalculatorRegular, filled: IconCalculatorFilled },
  calendar: { regular: IconCalendarRegular, filled: IconCalendarFilled },
  'calendar-check': { regular: IconCalendarCheckmarkRegular, filled: IconCalendarCheckmarkFilled },
  'calendar-day': { regular: IconCalendarDayRegular, filled: IconCalendarDayFilled },
  'calendar-today': { regular: IconCalendarTodayRegular, filled: IconCalendarTodayFilled },
  cart: { regular: IconCartRegular, filled: IconCartFilled },
  chart: { regular: IconDataTrendingRegular, filled: IconDataTrendingFilled },
  'chart-pie': { regular: IconDataPieRegular, filled: IconDataPieFilled },
  chat: { regular: IconChatMultipleRegular, filled: IconChatMultipleFilled },
  'checkbox-checked': { regular: IconCheckboxCheckedRegular, filled: IconCheckboxCheckedFilled },
  checklist: { regular: IconChecklistRegular, filled: IconChecklistFilled },
  checkmark: { regular: IconCheckmarkRegular, filled: IconCheckmarkFilled },
  'checkmark-circle': { regular: IconCheckmarkCircleRegular, filled: IconCheckmarkCircleFilled },
  'chevron-down': { regular: IconChevronDownRegular, filled: IconChevronDownFilled },
  'chevron-left': { regular: IconChevronLeftRegular, filled: IconChevronLeftFilled },
  'chevron-right': { regular: IconChevronRightRegular, filled: IconChevronRightFilled },
  'chevron-up': { regular: IconChevronUpRegular, filled: IconChevronUpFilled },
  circle: { regular: IconCircleRegular, filled: IconCircleFilled },
  'circle-half-fill': { regular: IconCircleHalfFillRegular, filled: IconCircleHalfFillFilled },
  'clipboard-list': { regular: IconClipboardListRegular, filled: IconClipboardListFilled },
  clock: { regular: IconClockRegular, filled: IconClockFilled },
  'cloud-upload': { regular: IconCloudArrowUpRegular, filled: IconCloudArrowUpFilled },
  code: { regular: IconCodeRegular, filled: IconCodeFilled },
  'coin-multiple': { regular: IconCoinMultipleRegular, filled: IconCoinMultipleFilled },
  copy: { regular: IconCopyRegular, filled: IconCopyFilled },
  'dark-theme': { regular: IconDarkThemeRegular, filled: IconDarkThemeFilled },
  database: { regular: IconDatabaseRegular, filled: IconDatabaseFilled },
  delete: { regular: IconDeleteRegular, filled: IconDeleteFilled },
  desktop: { regular: IconDesktopRegular, filled: IconDesktopFilled },
  dismiss: { regular: IconDismissRegular, filled: IconDismissFilled },
  'dismiss-circle': { regular: IconDismissCircleRegular, filled: IconDismissCircleFilled },
  'document-invoice': { regular: IconDocumentInvoiceRegular, filled: IconDocumentInvoiceFilled },
  'document-pdf': { regular: IconDocumentPdfRegular, filled: IconDocumentPdfFilled },
  'document-table': { regular: IconDocumentTableRegular, filled: IconDocumentTableFilled },
  'document-text': { regular: IconDocumentTextRegular, filled: IconDocumentTextFilled },
  edit: { regular: IconEditRegular, filled: IconEditFilled },
  'error-circle': { regular: IconErrorCircleRegular, filled: IconErrorCircleFilled },
  eye: { regular: IconEyeRegular, filled: IconEyeFilled },
  'eye-off': { regular: IconEyeOffRegular, filled: IconEyeOffFilled },
  filter: { regular: IconFilterRegular, filled: IconFilterFilled },
  'filter-dismiss': { regular: IconFilterDismissRegular, filled: IconFilterDismissFilled },
  flash: { regular: IconFlashRegular, filled: IconFlashFilled },
  folder: { regular: IconFolderRegular, filled: IconFolderFilled },
  'folder-open': { regular: IconFolderOpenRegular, filled: IconFolderOpenFilled },
  grid: { regular: IconGridRegular, filled: IconGridFilled },
  help: { regular: IconQuestionCircleRegular, filled: IconQuestionCircleFilled },
  history: { regular: IconHistoryRegular, filled: IconHistoryFilled },
  image: { regular: IconImageRegular, filled: IconImageFilled },
  info: { regular: IconInfoRegular, filled: IconInfoFilled },
  key: { regular: IconKeyRegular, filled: IconKeyFilled },
  link: { regular: IconLinkRegular, filled: IconLinkFilled },
  list: { regular: IconListRegular, filled: IconListFilled },
  location: { regular: IconLocationRegular, filled: IconLocationFilled },
  lock: { regular: IconLockClosedRegular, filled: IconLockClosedFilled },
  'lock-open': { regular: IconLockOpenRegular, filled: IconLockOpenFilled },
  logout: { regular: IconArrowEnterLeftRegular, filled: IconArrowEnterLeftRegular },
  money: { regular: IconMoneyRegular, filled: IconMoneyFilled },
  moon: { regular: IconWeatherMoonRegular, filled: IconWeatherMoonFilled },
  'more-horizontal': { regular: IconMoreHorizontalRegular, filled: IconMoreHorizontalFilled },
  'more-vertical': { regular: IconMoreVerticalRegular, filled: IconMoreVerticalFilled },
  note: { regular: IconNoteRegular, filled: IconNoteFilled },
  palette: { regular: IconColorRegular, filled: IconColorFilled },
  'panel-left': { regular: IconPanelLeftRegular, filled: IconPanelLeftFilled },
  payment: { regular: IconPaymentRegular, filled: IconPaymentFilled },
  people: { regular: IconPeopleRegular, filled: IconPeopleFilled },
  'people-community': { regular: IconPeopleCommunityRegular, filled: IconPeopleCommunityFilled },
  person: { regular: IconPersonRegular, filled: IconPersonFilled },
  'person-add': { regular: IconPersonAddRegular, filled: IconPersonAddFilled },
  'person-available': { regular: IconPersonAvailableRegular, filled: IconPersonAvailableFilled },
  'person-circle': { regular: IconPersonCircleRegular, filled: IconPersonCircleFilled },
  'person-delete': { regular: IconPersonDeleteRegular, filled: IconPersonDeleteFilled },
  'person-settings': { regular: IconPersonSettingsRegular, filled: IconPersonSettingsFilled },
  'person-tag': { regular: IconPersonTagRegular, filled: IconPersonTagFilled },
  phone: { regular: IconPhoneRegular, filled: IconPhoneFilled },
  power: { regular: IconPowerRegular, filled: IconPowerFilled },
  print: { regular: IconPrintRegular, filled: IconPrintFilled },
  'qr-code': { regular: IconQrCodeRegular, filled: IconQrCodeFilled },
  receipt: { regular: IconReceiptRegular, filled: IconReceiptFilled },
  ruler: { regular: IconRulerRegular, filled: IconRulerFilled },
  save: { regular: IconSaveRegular, filled: IconSaveFilled },
  scales: { regular: IconScalesRegular, filled: IconScalesFilled },
  scan: { regular: IconScanRegular, filled: IconScanFilled },
  search: { regular: IconSearchRegular, filled: IconSearchFilled },
  settings: { regular: IconSettingsRegular, filled: IconSettingsFilled },
  shield: { regular: IconShieldCheckmarkRegular, filled: IconShieldCheckmarkFilled },
  'shield-lock': { regular: IconShieldLockRegular, filled: IconShieldLockFilled },
  'shield-person': { regular: IconShieldPersonRegular, filled: IconShieldPersonFilled },
  signpost: { regular: IconDirectionsRegular, filled: IconDirectionsFilled },
  sparkle: { regular: IconSparkleRegular, filled: IconSparkleFilled },
  square: { regular: IconSquareRegular, filled: IconSquareFilled },
  'square-multiple': { regular: IconSquareMultipleRegular, filled: IconSquareMultipleFilled },
  star: { regular: IconStarRegular, filled: IconStarFilled },
  subtract: { regular: IconSubtractRegular, filled: IconSubtractFilled },
  'subtract-circle': { regular: IconSubtractCircleRegular, filled: IconSubtractCircleFilled },
  sun: { regular: IconWeatherSunnyRegular, filled: IconWeatherSunnyFilled },
  sync: { regular: IconArrowSyncRegular, filled: IconArrowSyncFilled },
  table: { regular: IconTableRegular, filled: IconTableFilled },
  tag: { regular: IconTagRegular, filled: IconTagFilled },
  'trending-down': { regular: IconArrowTrendingDownRegular, filled: IconArrowTrendingDownRegular },
  'trending-up': { regular: IconArrowTrendingRegular, filled: IconArrowTrendingRegular },
  'vehicle-truck': { regular: IconVehicleTruckRegular, filled: IconVehicleTruckFilled },
  wallet: { regular: IconWalletRegular, filled: IconWalletFilled },
  warning: { regular: IconWarningRegular, filled: IconWarningFilled },
} satisfies Record<string, IconPair>

export type IconName = keyof typeof ICONS

/**
 * PrimeVue 菜单项（Menu / TieredMenu 的 model）的 icon 是 string。
 * 菜单定义处用这个类型，图标名照样受检查；模板 #item 插槽里再 `item.icon as IconName`。
 */
export type IconMenuItem = import('primevue/menuitem').MenuItem & { icon?: IconName }
