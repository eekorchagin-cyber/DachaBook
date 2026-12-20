import { useEffect } from 'react'
import { localPath, navigate, useRoute } from './app/router'
import { inboxHasFiles } from './share/inbox'
import { applyAppearance, useSettings } from './app/store'
import { diaryFilterFromQuery } from './domain/diaryFilter'
import type { EventType } from './domain/types'
import { setWorkKinds } from './import/suggest'
import { LabScreen } from './lab/LabScreen'
import { DiaryBookScreen } from './screens/diary/DiaryBookScreen'
import { DiaryScreen } from './screens/diary/DiaryScreen'
import { AlbumScreen } from './screens/diary/AlbumScreen'
import { SameDayScreen } from './screens/diary/SameDayScreen'
import { ClimateScreen } from './screens/ClimateScreen'
import { EventEditor } from './screens/diary/EventEditor'
import { ShareScreen } from './screens/ShareScreen'
import { GuideScreen } from './screens/GuideScreen'
import { HomeScreen } from './screens/HomeScreen'
import { ArchiveScreen } from './screens/import/ArchiveScreen'
import { DayOneScreen } from './screens/import/DayOneScreen'
import { ImportScreen } from './screens/import/ImportScreen'
import { PlanScreen } from './screens/import/PlanScreen'
import { LibraryScreen } from './screens/library/LibraryScreen'
import { ReferenceEditor, ReferenceView } from './screens/library/ReferenceScreen'
import { BackupScreen } from './screens/BackupScreen'
import { ConflictsScreen } from './screens/ConflictsScreen'
import { ConsumablesScreen } from './screens/ConsumablesScreen'
import { DictionariesScreen, DictionaryScreen } from './screens/DictionariesScreen'
import { FolkSignsScreen } from './screens/FolkSignsScreen'
import { MoreScreen, TrashScreen } from './screens/MoreScreen'
import { ObjectsScreen } from './screens/ObjectsScreen'
import { WateringScreen } from './screens/WateringScreen'
import { MetersScreen } from './screens/MetersScreen'
import { ShoppingScreen } from './screens/ShoppingScreen'
import { TemplatesScreen } from './screens/TemplatesScreen'
import { WorksScreen } from './screens/WorksScreen'
import { SettingsScreen, WelcomeScreen } from './screens/SettingsScreen'
import { SyncScreen } from './screens/SyncScreen'

export default function App() {
  const route = useRoute()
  const settings = useSettings()

  useEffect(() => {
    if (settings) applyAppearance(settings)
  }, [settings])

  useEffect(() => {
    if (settings) setWorkKinds(settings.workKinds, settings.workKindRenames)
  }, [settings])

  const pathKey = route.path.join('/')
  const part = route.query.get('part')
  useEffect(() => {
    if (part) return
    window.scrollTo({ top: 0 })
  }, [pathKey, part])

  useEffect(() => {
    if (!settings?.authorName) return
    if (location.hash.replace(/^#\/?/, '').startsWith('share')) return
    void inboxHasFiles().then((has) => {
      if (has) navigate('/share')
    })
  }, [settings?.authorName])

  const [section, param] = route.path
  if (section === 'lab') return <LabScreen />
  if (!settings) return null
  if (!settings.authorName) return <WelcomeScreen />

  switch (section) {
    case 'share':
      return <ShareScreen />
    case 'diary':
      if (param === 'book') {
        return (
          <DiaryBookScreen
            key={route.query.toString()}
            settings={settings}
            filter={diaryFilterFromQuery(route.query)}
          />
        )
      }
      if (param === 'album') return <AlbumScreen />
      if (param === 'day') return <SameDayScreen settings={settings} date={route.query.get('date') ?? undefined} />
      if (param) {
        return (
          <EventEditor
            key={`${param}-${route.query.get('type') ?? ''}-${route.query.get('plan') ?? ''}-${route.query.get('due') ?? ''}-${route.query.get('water') ?? ''}-${route.query.get('photos') ?? ''}-${route.query.get('date') ?? ''}`}
            id={param === 'new' ? undefined : param}
            initialType={(route.query.get('type') as EventType | null) ?? 'work'}
            settings={settings}
            planId={route.query.get('plan') ?? undefined}
            planDue={route.query.get('due') ?? undefined}
            waterId={route.query.get('water') ?? undefined}
            initialPhotoIds={route.query.get('photos')?.split(',').filter(Boolean)}
            initialComment={route.query.get('comment') ?? undefined}
            initialDate={route.query.get('date') ?? undefined}
          />
        )
      }
      return (
        <DiaryScreen
          key={route.query.toString()}
          settings={settings}
          initialFilter={diaryFilterFromQuery(route.query)}
        />
      )
    case 'objects':
      return (
        <ObjectsScreen
          key={`${route.query.get('view') ?? 'objects'}-${route.query.get('from') ?? ''}-${route.query.get('group') ?? ''}-${route.query.get('object') ?? ''}`}
          initialView={route.query.get('view') === 'groups' || route.query.get('group') ? 'groups' : route.query.get('view') === 'equipment' ? 'equipment' : 'objects'}
          fromDictionaries={route.query.get('from') === 'dictionaries'}
          initialGroupId={route.query.get('group') ?? undefined}
          initialObjectId={route.query.get('object') ?? undefined}
          returnTo={localPath(route.query.get('back'))}
        />
      )
    case 'dictionaries':
      return param ? <DictionaryScreen kind={param} settings={settings} query={route.query} /> : <DictionariesScreen settings={settings} />
    case 'library':
      if (param === 'new') return <ReferenceEditor />
      if (param && route.path[2] === 'edit') return <ReferenceEditor id={param} />
      if (param) return <ReferenceView id={param} />
      return <LibraryScreen />
    case 'plan':
      return <PlanScreen />
    case 'works':
      return <WorksScreen settings={settings} />
    case 'shopping':
      return <ShoppingScreen />
    case 'templates':
      return <TemplatesScreen />
    case 'meters':
      return <MetersScreen />
    case 'climate':
      return <ClimateScreen />
    case 'watering':
      return <WateringScreen settings={settings} />
    case 'import':
      if (param === 'dayone') return <DayOneScreen />
      return <ImportScreen settings={settings} />
    case 'archive':
      return <ArchiveScreen />
    case 'backup':
      return <BackupScreen />
    case 'trash':
      return <TrashScreen />
    case 'sync':
      return <SyncScreen />
    case 'conflicts':
      return <ConflictsScreen />
    case 'consumables':
      return <ConsumablesScreen />
    case 'signs':
      return <FolkSignsScreen />
    case 'guide':
      return <GuideScreen section={route.query.get('section') ?? undefined} />
    case 'more':
      return <MoreScreen page={param} />
    case 'settings':
      return <SettingsScreen settings={settings} />
    default:
      return <HomeScreen authorName={settings.authorName} plotAddress={settings.plotAddress} photoPosition={settings.photoPosition} plotPhotoId={settings.plotPhotoId} />
  }
}
