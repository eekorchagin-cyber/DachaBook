export const SCHEMA_VERSION = 1

/** Служебные поля каждого документа (раздел 7 ТЗ). */
export interface DocMeta {
  id: string
  schemaVersion: number
  /** UUID редакции; меняется при каждом сохранении. */
  revision: string
  /** Редакция, от которой сделана правка; по ней, а не по времени, определяется конфликт. */
  baseRevision?: string
  createdAt: string
  updatedAt: string
  createdBy: string
  updatedBy: string
  /** Время перемещения в корзину. */
  deletedAt?: string
  /** SHA-256 содержимого документа без служебных полей. */
  checksum: string
}

export type MetaKey = keyof DocMeta

export type ObjectType = 'lawn' | 'garden' | 'beds' | 'plants' | 'place' | 'equipment'

export interface CareObject extends DocMeta {
  name: string
  type: ObjectType
  location?: string
  areaM2?: number
  plantCount?: number
  description?: string
  photoIds?: string[]
  /** Пояснения к фото: идентификатор файла → текст. */
  fileNotes?: Record<string, string>
  active: boolean
}

export interface PlantGroup extends DocMeta {
  name: string
  objectIds: string[]
  /** Площадь самих растений, м². Её берут удобрения в работе плана, если группа там выбрана. */
  areaM2?: number
  description?: string
  photoIds?: string[]
  fileNotes?: Record<string, string>
  active: boolean
}

export type EventType = 'work' | 'observation' | 'measurement'

export interface Measurement {
  temperature?: { value: number; unit: '°C' }
  /** Влажность поверхности почвы в исходной шкале прибора; без пересчёта между шкалами. */
  moisture?: { value: number; scale: string }
}

/** Откуда взята импортированная запись (раздел 3 ТЗ, «Сведения об источнике»). */
export interface ImportSource {
  app: 'evernote' | 'dayone'
  archiveItemIds: string[]
  files: string[]
  fingerprint: string
}

export type WeatherCondition = 'clear' | 'cloudy' | 'rain' | 'snow' | 'thunderstorm'

/**
 * Погода на участке в момент события (раздел 4 ТЗ). Заполняется на этапе 4 из Open-Meteo и потом не переписывается.
 * Архив погодного сервиса — модельная оценка, а не измерение на участке.
 */
export interface WeatherSnapshot {
  source: string
  kind: 'forecast' | 'archive' | 'manual'
  latitude: number
  longitude: number
  fetchedAt: string
  /** За час события или суточная сводка, если время события не указано. */
  period: 'hour' | 'day'
  /** Дата и час, для которых получены данные: при смене даты или времени записи погода запрашивается заново. */
  forDate?: string
  forTime?: string
  /** Осадки и облачность значком на карточке записи. */
  condition?: WeatherCondition
  airTemperature?: number
  airTemperatureMin?: number
  airTemperatureMax?: number
  precipitationMm?: number
  humidityPercent?: number
  windMs?: number
}

export interface DiaryEvent extends DocMeta {
  type: EventType
  /** Дата события ГГГГ-ММ-ДД в часовом поясе участка; отличается от даты создания записи. */
  date: string
  time?: string
  objectIds: string[]
  plantGroupIds: string[]
  workKind?: string
  comment: string
  photoIds: string[]
  attachmentIds: string[]
  measurement?: Measurement
  /** Пояснения к фото и вложениям этой записи: идентификатор файла → текст. */
  fileNotes?: Record<string, string>
  weather?: WeatherSnapshot
  /** Плановая работа, выполнение которой отмечено этой записью. */
  planWorkId?: string
  /** Эту работу больше не предлагать для плана. Сама запись дневника остаётся. */
  planSuggestionDismissed?: boolean
  /** Сколько расходных материалов ушло на работу; по этим данным планируются закупки. */
  consumables?: ConsumableUse[]
  source?: ImportSource
}

export interface ConsumableUse {
  consumableId: string
  quantity: number
}

/** Одна связка «группа растений + вид работ» для расходного материала. По ней считается, сколько материала нужно группе. */
export interface PlantUse {
  plantGroupId: string
  workKind: string
  /** Норма на 1 м² для этой группы; пусто — берётся общая норма материала. */
  ratePerM2?: number
  rateUnit?: string
  /** Сколько раз за сезон по инструкции для этой группы; пусто — из расписания работ плана. */
  applications?: number
}

/** Расходный материал для ухода за участком: удобрение, средство защиты, семена, мульча. */
export interface Consumable extends DocMeta {
  name: string
  /** Единица учёта: кг, л, шт. Расход в записях дневника указывается в ней же. */
  unit: string
  /** Сколько материала нужно на сезон, в unit: килограммы, литры или штуки. Не число упаковок. Если задана норма — считается само. */
  seasonQuantity?: number
  /** Норма одного внесения на 1 м². Единица — rateUnit, иначе unit. Пример: 20 г/м² при учёте в кг. */
  ratePerM2?: number
  rateUnit?: string
  /** Расход на 1 раз для оборудования без площади (уксус для бойлера, масло для косилки). Подставляется в работы без групп растений. */
  perUseQuantity?: number
  perUseUnit?: string
  /**
   * Расход на 1 раз по конкретному объекту или оборудованию: уксус для бойлера, масло для косилки.
   * Ключ — id объекта. Важнее запасного perUseQuantity; действует в работах без групп растений.
   */
  perUseByObject?: Record<string, { quantity: number; unit?: string }>
  /**
   * Сколько раз за сезон по инструкции (по умолчанию для связок с группами).
   * Если задан график инструкции — обычно совпадает с числом сроков/повторов графика.
   */
  applications?: number
  /**
   * График из инструкции производителя: сроки в году или окно сезона — тот же механизм, что у плана работ.
   * Пусто — только число applications.
   */
  instructionRecurrence?: 'yearly' | 'season'
  instructionPeriods?: PlanPeriod[]
  instructionSchedule?: SeasonSchedule
  /** Сколько есть сейчас, в unit. Ноль — запас пуст. */
  stockQuantity?: number
  /**
   * Если packUnit задан — сколько этого вещества в одной единице учёта (10 кг в одной уп.).
   * Иначе — сколько unit в одной магазинной упаковке.
   */
  packQuantity?: number
  /** В чём измеряется содержимое одной единицы учёта, когда unit — упаковка, а не кг или л: мл, л, г или кг. */
  packUnit?: string
  objectIds: string[]
  /** Пункт справочника «Виды расходных материалов»: удобрение, горюче-смазочные… */
  kind?: string
  /** Где материал лежит на участке: сарай, полка, шкаф. Похожие материалы предлагается класть туда же. */
  place?: string
  /** Группы и виды работ, для которых считается этот материал. Площадь берётся у группы, число внесений — из плана. */
  plantUses?: PlantUse[]
  /** Что это за материал и для чего он. */
  description?: string
  /** Страница в интернете: инструкция производителя, магазин. */
  url?: string
  note?: string
  photoIds?: string[]
  fileNotes?: Record<string, string>
  active: boolean
}

/** Народная примета или совет на день года (без привязки к году). */
export interface FolkSign extends DocMeta {
  month: number
  day: number
  title: string
  text: string
  source?: { title: string; url?: string }
}

export type UploadState = 'local' | 'pending' | 'uploading' | 'uploaded' | 'error'

/** Метаданные файла; содержимое лежит отдельно в таблице files. */
export interface StoredFile extends DocMeta {
  role: 'photo' | 'attachment'
  fileName: string
  mime: string
  size: number
  sha256: string
  width?: number
  height?: number
  thumbWidth?: number
  thumbHeight?: number
  uploadState: UploadState
}

export interface ReferenceMaterial extends DocMeta {
  title: string
  /** Очищенная разметка: заголовки, списки, таблицы, ссылки, изображения. */
  html: string
  tags: string[]
  objectIds: string[]
  plantGroupIds: string[]
  fileIds: string[]
  source?: ImportSource
}

export interface PlanPeriod {
  month: number
  week?: number
}

export interface PlanDraftItem extends DocMeta {
  itemType: 'work' | 'observation'
  periods: PlanPeriod[]
  text: string
  objectIds: string[]
  plantGroupIds: string[]
  fileIds: string[]
  /** Сезоны, в которых работа отмечена выполненной (из флажков Evernote или вручную). */
  seasonsDone: number[]
  transferred: boolean
  source?: ImportSource
}

/**
 * Условие готовности, привязанное к заморозкам (раздел 4 ТЗ): «до первых осенних заморозков за N дней»
 * или «после весенних заморозков — в ближайший выбранный день недели». Порог — минимальная температура воздуха за сутки.
 */
export type WorkCondition =
  | { type: 'beforeAutumnFrost'; leadDays: number; thresholdC?: number }
  | { type: 'afterSpringFrost'; weekday?: number; calmDays?: number; thresholdC?: number }
  /**
   * Готовность по наблюдению в дневнике: когда появилась запись с таким текстом в этом году,
   * работа становится готовой. Примеры: «Снег сошёл», «Почва просохла».
   */
  | { type: 'observation'; text: string }
  /** Подпись из справочника условий. День сама не назначает: в прогнозе нет правила для этого текста. */
  | { type: 'label'; text: string }

/** Состояние работы в одном сезоне (год): выполнена, перенесена или пропущена. Нет записи — работа ещё не отмечена. */
export interface WorkSeason {
  status: 'done' | 'postponed' | 'skipped'
  /** Дата выполнения или новая дата после переноса. */
  date?: string
  eventId?: string
}

/**
 * Повтор внутри сезона, каждый год в том же окне дат.
 * Если окончание раньше начала (ноябрь — март), окно переходит на следующий календарный год.
 * Либо дни недели, либо шаг в неделях от первого дня окна — одновременно не оба.
 * Время суток — подпись, когда работу удобно делать; напоминание в этот час не приходит.
 */
export interface SeasonSchedule {
  fromMonth: number
  fromDay: number
  toMonth: number
  toDay: number
  /** 1 — каждую неделю, 2 — раз в две недели. Пусто, если заданы дни недели. */
  everyWeeks?: number
  /** 1 — понедельник … 7 — воскресенье. */
  weekdays?: number[]
  timeFrom?: string
  timeTo?: string
}

/** Плановая работа: каждый год, один раз или по расписанию внутри сезона. */
export interface PlanWork extends DocMeta {
  title: string
  workKind?: string
  /** Уход за растениями. Пусто — как у вида работы в справочнике: работа следует справочнику. */
  plantCare?: boolean
  objectIds: string[]
  plantGroupIds: string[]
  note?: string
  recurrence: 'yearly' | 'once' | 'season'
  /** Ориентир по календарю: месяцы и недели; пусто — срок задаёт условие или расписание сезона. */
  periods: PlanPeriod[]
  condition?: WorkCondition
  /** Окно и шаг повтора, если recurrence равен season. */
  seasonSchedule?: SeasonSchedule
  /** Даты короткой отметки «сделано» без записи в дневнике. */
  doneDates?: string[]
  /** Пропуск только этого раза по расписанию: снега не было, на даче не были — следующий срок остаётся. */
  skippedDates?: string[]
  /** Слова для поиска таких работ в дневнике прошлых лет (например, «водопровод» и «слил»). */
  historyWords?: string[][]
  sourceDraftId?: string
  /** Материалы, которые расходуются на эту работу. Сколько нужно на сезон считается здесь, по расписанию работы. */
  consumableIds?: string[]
  /** Сколько материала уходит на один раз именно этой работы. Если нет — для группы считается по норме на м². */
  consumableRates?: Record<string, { quantity: number; unit?: string }>
  photoIds?: string[]
  fileNotes?: Record<string, string>
  seasons: Record<string, WorkSeason>
  active: boolean
}

export interface ImportArchiveItem extends DocMeta {
  sourceFileId: string
  sourceFileName: string
  noteTitle: string
  kind: 'note' | 'row' | 'outside-table'
  month?: number
  week?: string
  text: string
  rawDate?: string
  checkbox?: 'checked' | 'unchecked' | 'none'
  fingerprint: string
  createdRecordIds: string[]
}

/**
 * Зона полива (раздел 6 ТЗ): газон, сад и грядки независимы.
 * Если окончание сезона раньше начала, окно переходит на следующий календарный год.
 */
export type WateringKind = 'sprinkler' | 'drip' | 'hose' | 'other'

export interface WateringZone extends DocMeta {
  name: string
  kind: WateringKind
  objectIds: string[]
  plantGroupIds: string[]
  areaM2?: number
  dripLineM?: number
  emitters?: number
  soil?: string
  /** Производительность системы, л/мин. */
  flowLpm?: number
  /** 1 — понедельник … 7 — воскресенье. */
  weekdays: number[]
  durationMin: number
  timeFrom?: string
  fromMonth: number
  fromDay: number
  toMonth: number
  toDay: number
  /** Не поливать, если осадки вчера+сегодня или прогноз на сегодня не меньше этого (мм). */
  skipRainMm: number
  skippedDates?: string[]
  note?: string
  active: boolean
}

/** Строка списка «Купить»: рассчитанная покупка материала. */
export type ShoppingStatus = 'toBuy' | 'bought'

export interface ShoppingItem extends DocMeta {
  consumableId: string
  name: string
  /** Сколько купить в unit. */
  quantity: number
  unit: string
  status: ShoppingStatus
  /** Работы плана, из которых позиция попала в список. */
  workIds: string[]
}

/** Снимок плановой работы в шаблоне: без сезонных отметок и без привязки к id группы. */
export interface PlanTemplateItem {
  title: string
  workKind?: string
  plantCare?: boolean
  note?: string
  recurrence: PlanWork['recurrence']
  periods: PlanPeriod[]
  condition?: WorkCondition
  seasonSchedule?: SeasonSchedule
  historyWords?: string[][]
  /** Нормы материалов по названию — id на другом участке могут отличаться. */
  consumableRatesByName?: Record<string, { quantity: number; unit?: string }>
}

/** Шаблон плана по культуре: набор работ, который можно применить к группе растений. */
export interface PlanTemplate extends DocMeta {
  name: string
  items: PlanTemplateItem[]
  active: boolean
}

export type UtilityKind = 'water' | 'electricity' | 'gas' | 'other'

/** Счётчик воды, электричества, газа или другой. */
export interface UtilityMeter extends DocMeta {
  name: string
  kind: UtilityKind
  unit: string
  active: boolean
}

/** Показание счётчика на дату (нарастающий итог). */
export interface UtilityReading extends DocMeta {
  meterId: string
  date: string
  value: number
  note?: string
}

export interface Collections {
  objects: CareObject
  plantGroups: PlantGroup
  events: DiaryEvent
  files: StoredFile
  references: ReferenceMaterial
  planDrafts: PlanDraftItem
  importArchive: ImportArchiveItem
  consumables: Consumable
  folkSigns: FolkSign
  planWorks: PlanWork
  wateringZones: WateringZone
  shoppingItems: ShoppingItem
  planTemplates: PlanTemplate
  utilityMeters: UtilityMeter
  utilityReadings: UtilityReading
}

export type CollectionName = keyof Collections

export type DocInput<T extends DocMeta> = Omit<T, MetaKey> & { id?: string }
