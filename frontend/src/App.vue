<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, provide, reactive, ref, watch } from 'vue'
import AppIcon from './components/AppIcon.vue'
import AppSidebar from './components/AppSidebar.vue'
import BodyViewer from './components/BodyViewer.vue'
const SymptomAssistant = defineAsyncComponent(() => import('./components/SymptomAssistant.vue'))
const AiSymptomAssistant = defineAsyncComponent(() => import('./components/AiSymptomAssistant.vue'))
const AiAssessmentSummary = defineAsyncComponent(() => import('./components/AiAssessmentSummary.vue'))
const AiHistoryView = defineAsyncComponent(() => import('./components/AiHistoryView.vue'))
import { useAiAssessment } from './composables/useAiAssessment'
import type { BodySide } from './types/ai'
import type { PatientSide } from './data/bodyParts'
const AssessmentSummary = defineAsyncComponent(() => import('./components/AssessmentSummary.vue'))
import OverviewView from './components/OverviewView.vue'
const HealthDashboard = defineAsyncComponent(() => import('./dashboard/HealthDashboard.vue'))
import LanguageSwitcher from './components/LanguageSwitcher.vue'
import { t } from './i18n'
const HistoryView = defineAsyncComponent(() => import('./components/HistoryView.vue'))
const SettingsView = defineAsyncComponent(() => import('./components/SettingsView.vue'))
import AppDialog from './components/AppDialog.vue'
import GuidedTour from './components/GuidedTour.vue'
import { tourSteps } from './components/tour'
import { useAssessment } from './composables/useAssessment'
import { assessmentRepository } from './services/localAssessmentRepository'
import { getRegion } from './data/regions'
import type { Assessment, DemoSettings, Navigation, RegionId } from './types'
import { createEyeContext,eyeContextKey } from './eye/context'
import { createBodyDisplayContext, bodyDisplayKey } from './avatar/context'
const EyeSummary = defineAsyncComponent(() => import('./eye/EyeSummary.vue'))
const CancerReportHistory = defineAsyncComponent(() => import('./cancer/CancerReportHistory.vue'))
import type { DentalMode } from './dental/model'
import type { TwinDocument } from './twin/model'

const dentalHashes = ['#dental', '#orthodontics', '#dental-data', '#dental-cases']
const page = ref<Navigation>(dentalHashes.includes(window.location.hash) ? 'Dental studio' : window.location.hash === '#twin' ? 'Patient twin' : window.location.hash === '#cancer' ? 'Cancer research' : window.location.hash === '#assistant' ? 'Clinical assistant' : window.location.hash === '#agents' ? 'Care team' : window.location.hash === '#dashboard' ? 'Health dashboard' : window.location.hash === '#game' ? 'Cell Strike' : window.location.hash === '#triage' ? 'Triage game' : window.location.hash === '#surgery' ? 'Surgery game' : window.location.hash === '#sim' ? 'Twin simulator' : 'Body explorer')
const DentalWorkspace = defineAsyncComponent(() => import('./dental/DentalWorkspace.vue'))
const dentalMode = ref<DentalMode>(window.location.hash === '#orthodontics' ? 'braces' : window.location.hash === '#dental-data' ? 'research' : window.location.hash === '#dental-cases' ? 'cases' : 'pain')
const dentalOpened = ref(page.value === 'Dental studio'), dentalSessionKey = ref(0)
watch(page, value => { if (value === 'Dental studio') dentalOpened.value = true })
function openDental(mode: 'pain' | 'braces' = 'pain') { dentalMode.value = mode; navigate('Dental studio') }
function dentalModeChanged(mode: DentalMode) { dentalMode.value = mode; if (page.value === 'Dental studio') window.history.replaceState(null, '', dentalHash()) }
function dentalHash() { return dentalMode.value === 'braces' ? '#orthodontics' : dentalMode.value === 'research' ? '#dental-data' : dentalMode.value === 'cases' ? '#dental-cases' : '#dental' }
function syncDentalHash() { const hash = window.location.hash; if (dentalHashes.includes(hash)) { dentalMode.value = hash === '#orthodontics' ? 'braces' : hash === '#dental-data' ? 'research' : hash === '#dental-cases' ? 'cases' : 'pain'; page.value = 'Dental studio' } }
onMounted(() => window.addEventListener('hashchange', syncDentalHash))
onBeforeUnmount(() => window.removeEventListener('hashchange', syncDentalHash))
const EyeWorkspace = defineAsyncComponent(() => import('./eye/EyeWorkspace.vue'))
const PatientTwinWorkspace = defineAsyncComponent(() => import('./twin/PatientTwinWorkspace.vue'))
const CancerWorkspace = defineAsyncComponent(() => import('./cancer/CancerWorkspace.vue'))
const CellStrike = defineAsyncComponent(() => import('./game/CellStrike.vue'))
const TriageGame = defineAsyncComponent(() => import('./game/TriageGame.vue'))
const SurgeryGame = defineAsyncComponent(() => import('./surgery/SurgeryGame.vue'))
const SimulatorWorkspace = defineAsyncComponent(() => import('./sim/SimulatorWorkspace.vue'))
function syncGameHash() { if (window.location.hash === '#game') page.value = 'Cell Strike'; else if (window.location.hash === '#triage') page.value = 'Triage game'; else if (window.location.hash === '#surgery') page.value = 'Surgery game'; else if (window.location.hash === '#sim') page.value = 'Twin simulator' }
const simOpened = ref(page.value === 'Twin simulator')
watch(page, value => { if (value === 'Twin simulator') simOpened.value = true })
onMounted(() => window.addEventListener('hashchange', syncGameHash))
onBeforeUnmount(() => window.removeEventListener('hashchange', syncGameHash))
const ClinicalWorkspace = defineAsyncComponent(() => import('./clinical/ClinicalWorkspace.vue'))
const clinicalOpened = ref(window.location.hash === '#assistant'), clinicalSessionKey = ref(0)
watch(page, value => { if (value === 'Clinical assistant') clinicalOpened.value = true })
function syncClinicalHash() { if (window.location.hash === '#assistant') page.value = 'Clinical assistant' }
onMounted(() => window.addEventListener('hashchange', syncClinicalHash))
onBeforeUnmount(() => window.removeEventListener('hashchange', syncClinicalHash))
const AgentWorkspace = defineAsyncComponent(() => import('./agents/AgentWorkspace.vue'))
const agentsOpened = ref(window.location.hash === '#agents'), agentsSessionKey = ref(0)
watch(page, value => { if (value === 'Care team') agentsOpened.value = true })
function syncAgentsHash() { if (window.location.hash === '#agents') page.value = 'Care team' }
onMounted(() => window.addEventListener('hashchange', syncAgentsHash))
onBeforeUnmount(() => window.removeEventListener('hashchange', syncAgentsHash))
const cancerOpened = ref(window.location.hash === '#cancer'), cancerSessionKey = ref(0)
watch(page, value => { if (value === 'Cancer research') cancerOpened.value = true })
function syncCancerHash() { if (window.location.hash === '#cancer') page.value = 'Cancer research' }
onMounted(() => window.addEventListener('hashchange', syncCancerHash))
onBeforeUnmount(() => window.removeEventListener('hashchange', syncCancerHash))
const patientTwin = ref<TwinDocument | null>(null)
const twinInitialPart = ref<RegionId | null>(null)
const eyeOpen = ref(window.location.hash === '#eye')
const mobileNav = ref(false)
const largeText = ref(false)
const theme = ref<'light' | 'dark'>(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
function toggleTheme() { theme.value = theme.value === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = theme.value; try { localStorage.setItem('humantwin.theme', theme.value) } catch {} }
const historyKey = ref(0)
// Every page now supports dark mode; kept as a hook in case a future module needs a light canvas.
const lightOnlyPages: Navigation[] = []
const quickLinks: { label: Navigation; short: string; icon: string }[] = [{ label: 'Overview', short: 'Home', icon: 'overview' }, { label: 'Body explorer', short: 'Body', icon: 'body' }, { label: 'Cancer research', short: 'Cancer', icon: 'scan' }, { label: 'History', short: 'History', icon: 'history' }]
function reportSaved() { historyKey.value++; notify('Report saved to History.') }
try { largeText.value = localStorage.getItem('humantwin.textSize') === 'large' } catch {}
watch(largeText, value => { try { localStorage.setItem('humantwin.textSize', value ? 'large' : 'standard') } catch {} })
const profileOpen = ref(false)
const settings = reactive(assessmentRepository.loadSettings())
const flow = useAssessment(settings)
const eye = createEyeContext()
provide(eyeContextKey,eye)
const ai = useAiAssessment()
let bodyPreferenceStorage: Storage | undefined
try { bodyPreferenceStorage = window.localStorage } catch {}
const bodyDisplay = createBodyDisplayContext(bodyPreferenceStorage)
provide(bodyDisplayKey, bodyDisplay)
watch(() => ai.state.user?.id ?? null, id => bodyDisplay.setAccount(id), { immediate: true })
onBeforeUnmount(bodyDisplay.dispose)
watch(() => ai.state.user?.id, () => { cancerSessionKey.value++; clinicalSessionKey.value++; agentsSessionKey.value++ })
watch(() => ai.state.user?.id, (value, previous) => { if (value !== previous) { patientTwin.value = null; if(previous!==undefined)dentalSessionKey.value++ } })
const demoConsent = ref(false)
const chatMode = ref<'ai' | 'demo'>('demo')
try { if (sessionStorage.getItem('humantwin.chatMode') === 'ai') chatMode.value = 'ai' } catch {}
function setMode(value: 'ai' | 'demo') { if (value === chatMode.value) return; ai.reset(region.value); chatMode.value = value; try { sessionStorage.setItem('humantwin.chatMode', value) } catch {} }
onMounted(ai.init)
onBeforeUnmount(ai.dispose)
const patientSide = ref<PatientSide>('left')
watch(patientSide,value=>{eye.session.model_side=value})
watch(()=>ai.state.user?.id,(value,previous)=>{if(previous!==undefined&&value!==previous){eye.reset();eye.acknowledged.value=false}})
function changeSide(value: BodySide) { if (value === 'left' || value === 'right') patientSide.value = value; ai.reset(region.value, value); ai.state.notice = 'Changing the side starts a fresh assessment.' }
function selectSide(value: PatientSide) { patientSide.value = value; flow.setSide(value); if (chatMode.value === 'ai') changeSide(value) }
async function openAiRecord(id: string) { if (await ai.openSaved(id)) { flow.selectRegion(ai.state.region); navigate('Body explorer') } }
const { region, messages, answers, pain, step, pending, error, options, complete, saved, canRetry } = flow
const assessments = ref<Assessment[]>([])
const storageError = ref('')
try { assessments.value = assessmentRepository.list() } catch (e) { storageError.value = e instanceof Error ? e.message : 'Local storage is unavailable. You can still use the demo and export your summary.' }
const dialog = ref<'help' | 'clear' | 'assessment' | 'account' | null>(null)
const accountEmail = ref(''), accountPassword = ref(''), accountRegister = ref(false), accountError = ref(''), signingOut = ref(false)
function openAccount(register = false) { accountRegister.value = register; accountEmail.value = ''; accountPassword.value = ''; accountError.value = ''; profileOpen.value = false; dialog.value = 'account' }
function switchAccountMode() { accountRegister.value = !accountRegister.value; accountPassword.value = ''; accountError.value = '' }
async function submitAccount() {
  if (ai.state.authPending) return
  accountError.value = ''
  const password = accountPassword.value
  accountPassword.value = ''
  await ai.authenticate(accountEmail.value.trim(), password, accountRegister.value)
  if (ai.state.user) { if (dialog.value === 'account') dialog.value = null; notify('Signed in. Your workspace is ready.') }
  else accountError.value = ai.state.error || 'Sign in failed. Please try again.'
}
async function signOutAccount() {
  if (signingOut.value) return
  signingOut.value = true
  try { await ai.logout(); profileOpen.value = false; notify(ai.state.user ? ai.state.error : 'Signed out.') }
  finally { signingOut.value = false }
}
watch(dialog, value => { if (value !== 'account') { accountPassword.value = ''; accountError.value = '' } })
const inspected = ref<Assessment | null>(null)
// Guided tour: a non-modal card that opens each main page in turn.
const tourStep = ref<number | null>(null)
function startTour() { dialog.value = null; tourStep.value = 0 }
watch(tourStep, value => { if (value !== null) navigate(tourSteps[value].page) })
const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout>
function notify(message: string) { toast.value = message; clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.value = '', 4500) }
onBeforeUnmount(() => clearTimeout(toastTimer))
const title = computed(() => t({ Overview: 'Your body. Better understood.', 'Body explorer': 'Where does it hurt?', 'Dental studio': 'Your smile. In detail.', 'Health dashboard': 'Your health, at a glance.', 'Patient twin': 'One subject. An evolving model.', 'Clinical assistant': 'Tell me what you feel. See why.', 'Care team': 'One request. A whole care team.', 'Cancer research': 'Cancer care intelligence', 'Cell Strike': 'Cell Strike', 'Triage game': 'Beat the Triage', 'Surgery game': 'Operating theatre', 'Twin simulator': 'A living twin. Treat it and see.', Assessments: 'Your assessments', History: 'Assessment history', Settings: 'Make yourself comfortable' }[page.value]))
const subtitle = computed(() => t({ Overview: 'A simple way to explore your digital twin.', 'Body explorer': 'Select an area to explore anatomy or start a focused assessment.', 'Dental studio': 'Interactive dental anatomy, tooth-specific pain intake, and an orthodontic research workspace.', 'Health dashboard': 'Animated sample vitals and a simulated AI scan. Sample data only, not from a device or a patient.', 'Patient twin': 'Time-stamped observations, a personal reference, and transparent research projections.', 'Cancer research': 'Image analysis, trusted knowledge and a clear path to clinical review.', 'Clinical assistant': 'Choose the anatomy, answer adaptive questions, and see the evidence behind every suggestion.', 'Care team': 'Cooperating agents plan, check and explain with sources, and show every step they take.', 'Cell Strike': 'Arcade shooter', 'Triage game': 'A learning game: read a patient story, decide how urgent it is, and compare with the AI.', 'Surgery game': 'A learning game: operate step by step while an AI assistant watches for safety and helps when you forget.', 'Twin simulator': 'Give medicines, fluids and operations to a simulated patient and watch the body react. An AI assistant explains every change.', Assessments: chatMode.value === 'ai' ? 'Conversations saved to your account with your consent.' : 'Your saved demonstration summaries.', History: chatMode.value === 'ai' ? 'Your consented account records.' : 'History saved in this browser.', Settings: 'Preferences, storage controls, and scripted demo tools.' }[page.value]))
function navigate(value: Navigation) { if (value !== 'Body explorer') twinInitialPart.value = null; page.value = value; window.scrollTo(0, 0); mobileNav.value = false; profileOpen.value = false; window.history.replaceState(null, '', window.location.pathname + window.location.search + (value === 'Patient twin' ? '#twin' : value === 'Cancer research' ? '#cancer' : value === 'Clinical assistant' ? '#assistant' : value === 'Care team' ? '#agents' : value === 'Health dashboard' ? '#dashboard' : value === 'Cell Strike' ? '#game' : value === 'Triage game' ? '#triage' : value === 'Surgery game' ? '#surgery' : value === 'Twin simulator' ? '#sim' : value === 'Dental studio' ? dentalHash() : '')) }
function start(id?: RegionId) { eye.reset(); eyeOpen.value = false; flow.selectRegion(id ?? null); ai.reset(id ?? null); demoConsent.value = false; navigate('Body explorer') }
function select(id: RegionId, side?: PatientSide) {
  eyeOpen.value = false
  if (side) patientSide.value = side
  if (region.value !== id) { flow.selectRegion(id, side); ai.reset(id, side ?? 'unknown'); demoConsent.value = false }
  else if (side) { flow.setSide(side); if (chatMode.value === 'ai' && ai.state.side !== side) ai.reset(id, side) }
}
function exploreTwin(id: RegionId, side?: PatientSide) { twinInitialPart.value = id; select(id, side); navigate('Body explorer') }
function saveAssessment() {
  const item = flow.snapshot()
  if (!item || pending.value || !demoConsent.value) return
  try {
    if (settings.rememberHistory) {
      assessmentRepository.save(item)
      assessments.value = [item, ...assessments.value.filter(a => a.id !== item.id)].slice(0, 50)
    } else assessments.value = [item, ...assessments.value.filter(a => a.id !== item.id)].slice(0, 50)
    saved.value = true
    notify(settings.rememberHistory ? 'Assessment saved in this browser.' : 'Assessment saved for this session.')
  } catch { storageError.value = 'Your assessment could not be saved. Browser storage may be full or unavailable. You can export the summary as JSON.' }
}
function exportAssessment(item = flow.snapshot()) {
  if (!item || pending.value) return
  const blob = new Blob([JSON.stringify({ demonstration: true, disclaimer: 'Scripted demonstration. Not a medical diagnosis.', ...item }, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `humantwin-${item.region}-${item.createdAt.slice(0, 10)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  notify('Demo summary exported.')
}
function removeAssessment(id: string) {
  try { assessmentRepository.remove(id); assessments.value = assessments.value.filter(a => a.id !== id); notify('Assessment deleted.'); if (flow.snapshot()?.id === id) saved.value = false }
  catch { storageError.value = 'The assessment could not be removed from browser storage. Try clearing local history in Settings.' }
}
function clearHistory() {
  try { assessmentRepository.clear(); assessments.value = []; storageError.value = ''; saved.value = false; dialog.value = null; notify('Local assessment history cleared.') }
  catch { storageError.value = 'Browser storage is unavailable. Enable local storage to clear persisted history.'; dialog.value = null }
}
function updateSettings(key: keyof DemoSettings, value: boolean) {
  settings[key] = value
  try { assessmentRepository.saveSettings(settings) } catch { notify('Preferences apply to this session. Browser storage is unavailable.') }
}
function inspect(item: Assessment) { inspected.value = item; dialog.value = 'assessment' }
watch(pain, () => saved.value = false)
</script>
<template>
  <div class="app-shell" :class="{ 'reduced-motion': settings.reducedMotion, 'large-text': largeText, 'light-content': lightOnlyPages.includes(page) }" @keydown.esc="profileOpen = false; mobileNav = false">
    <a class="skip-link" href="#main-content">{{ $t('Skip to main content') }}</a>
    <header class="topbar"><div class="brand-section"><button class="mobile-menu icon-button" :aria-label="$t('Open navigation')" :aria-expanded="mobileNav" @click="mobileNav = !mobileNav"><AppIcon name="menu"/></button><a href="#" class="brand" :aria-label="$t('HumanTwin overview')" @click.prevent="navigate('Overview')"><img class="brand-mark" src="/brand/humantwin-mark.svg" alt="" width="45" height="45"/><span>Human<span class="brand-twin">Twin</span></span></a></div><span class="header-divider"></span><div class="product-title">{{ $t('Intelligent health workspace') }}</div><span v-if="page !== 'Cancer research' && page !== 'Clinical assistant' && page !== 'Care team'" class="demo-badge"><i></i>{{ $t(page === 'Cell Strike' ? 'Arcade' : page === 'Triage game' || page === 'Surgery game' || page === 'Twin simulator' ? 'Learning game' : page === 'Dental studio' ? 'Oral research' : page === 'Patient twin' ? 'Twin research' : chatMode === 'ai' ? 'AI prototype' : region === 'eyes' && page === 'Body explorer' ? 'Eye prototype' : 'Scripted demo') }}</span><div class="header-actions"><button class="header-toggle" :aria-label="$t(theme === 'dark' ? 'Use light theme' : 'Use dark theme')" :aria-pressed="theme === 'dark'" v-tooltip="$t(theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme')" @click="toggleTheme"><AppIcon :name="theme === 'dark' ? 'sun' : 'moon'" :size="18"/><span class="toggle-label">{{ $t(theme === 'dark' ? 'Light' : 'Dark') }}</span></button><button class="text-size-button header-toggle" :aria-label="$t(largeText ? 'Use standard text size' : 'Increase text size')" :aria-pressed="largeText" v-tooltip="$t(largeText ? 'Text size: large (select for standard)' : 'Text size: standard (select for larger text)')" @click="largeText = !largeText"><AppIcon name="textSize" :size="18"/><span class="toggle-label">{{ $t('Text size') }}</span></button><LanguageSwitcher/><button v-if="!ai.state.user" class="button-secondary header-sign-in" @click="openAccount()">{{ $t('Sign in') }}</button><button v-tooltip="$t('Help and demo information')" class="help-button" :aria-label="$t('Help and demo information')" @click="dialog = 'help'"><AppIcon name="help" :size="21"/></button><div class="profile-menu"><button v-tooltip="$t('Account menu')" class="profile-button" :aria-label="`${$t(ai.state.user ? 'Member' : 'Guest')}, ${$t('Account menu')}`" :aria-expanded="profileOpen" aria-controls="profile-dropdown" @click="profileOpen = !profileOpen"><span class="profile-avatar"><AppIcon name="user" :size="19"/></span><span>{{ $t(ai.state.user ? 'Member' : 'Guest') }}</span><AppIcon name="chevronDown" :size="15"/></button><div v-if="profileOpen" id="profile-dropdown" class="profile-dropdown"><strong>{{ $t(ai.state.user ? 'Your account' : 'Guest workspace') }}</strong><p class="account-email">{{ ai.state.user?.email || $t('Sign in to use local dental tools') }}</p><template v-if="!ai.state.user"><button @click="openAccount()"><AppIcon name="user" :size="16"/>{{ $t('Sign in') }}</button><button @click="openAccount(true)"><AppIcon name="plus" :size="16"/>{{ $t('Create account') }}</button></template><button v-else :disabled="signingOut" @click="signOutAccount"><AppIcon name="user" :size="16"/>{{ $t(signingOut ? 'Signing out…' : 'Sign out') }}</button><button @click="navigate('Settings')"><AppIcon name="settings" :size="16"/>{{ $t('Preferences') }}</button><button @click="dialog = 'help'; profileOpen = false"><AppIcon name="info" :size="16"/>{{ $t('About this demo') }}</button></div></div></div></header>
    <AppSidebar :active="page" :open="mobileNav" :demo="chatMode === 'demo'" @navigate="navigate" @close="mobileNav = false"/>
    <main v-page-motion="page" id="main-content" class="main-content" tabindex="-1">
      <div v-if="page !== 'Cell Strike'" class="page-heading"><div><div class="breadcrumb">{{ $t('WORKSPACE') }} <AppIcon name="chevronRight" :size="11"/><span>{{ $t(page) }}</span></div><h1>{{ title }}</h1><p>{{ subtitle }}</p></div><button v-if="page !== 'Settings' && page !== 'Patient twin' && page !== 'Dental studio' && page !== 'Cancer research' && page !== 'Clinical assistant' && page !== 'Care team' && page !== 'Health dashboard' && page !== 'Triage game' && page !== 'Surgery game' && page !== 'Twin simulator'" class="new-assessment button-secondary" @click="start()"><AppIcon name="plus" :size="16"/>{{ $t('New assessment') }}</button></div>
      <div v-if="page !== 'Patient twin' && page !== 'Dental studio' && page !== 'Cancer research' && page !== 'Clinical assistant' && page !== 'Care team' && page !== 'Health dashboard' && page !== 'Cell Strike' && page !== 'Triage game' && page !== 'Surgery game' && page !== 'Twin simulator'" class="ai-mode-bar"><div class="segmented" :aria-label="$t('Chat mode')"><button :class="{ chosen: chatMode === 'ai' }" :aria-pressed="chatMode === 'ai'" @click="setMode('ai')">{{ $t('AI assistant') }}</button><button :class="{ chosen: chatMode === 'demo' }" :aria-pressed="chatMode === 'demo'" @click="setMode('demo')">{{ $t('Scripted demo') }}</button></div><span>{{ $t(chatMode === 'ai' ? 'Clinical review required before patient use' : region === 'eyes' ? 'Adaptive eye interview and learning library; clinical review pending' : 'Mock questionnaire; no AI or medical triage') }}</span></div>
      <div v-if="storageError" class="storage-error" role="alert"><AppIcon name="error" :size="19"/><p>{{ $t(storageError) }}</p><button @click="navigate('Settings')">{{ $t('Settings') }}</button></div>
      <ClinicalWorkspace v-if="clinicalOpened" v-show="page === 'Clinical assistant'" :key="clinicalSessionKey" :user="ai.state.user" :reduced-motion="settings.reducedMotion" @sign-in="openAccount()"/><AgentWorkspace v-if="agentsOpened" v-show="page === 'Care team'" :key="agentsSessionKey" :user="ai.state.user" :twin="patientTwin" :reduced-motion="settings.reducedMotion" @sign-in="openAccount()"/><CancerWorkspace v-if="cancerOpened" v-show="page === 'Cancer research'" :key="cancerSessionKey" :user="ai.state.user" :twin-subject="patientTwin?.subject_id" @sign-in="openAccount()" @open-twin="navigate('Patient twin')" @saved="reportSaved"/><DentalWorkspace v-if="dentalOpened" v-show="page === 'Dental studio'" :key="dentalSessionKey" :initial-mode="dentalMode" :reduced-motion="settings.reducedMotion" :user="ai.state.user" :auth-pending="ai.state.authPending" :auth-error="ai.state.error" @authenticate="ai.authenticate" @mode="dentalModeChanged" @close="navigate('Body explorer')"/><template v-if="page === 'Body explorer'"><EyeWorkspace v-if="eyeOpen" :side="patientSide" :reduced-motion="settings.reducedMotion" :user="ai.state.user" :auth-pending="ai.state.authPending" :auth-error="ai.state.error" @close="eyeOpen = false" @side="patientSide = $event" @authenticate="ai.authenticate"/><template v-else><button v-if="region === 'eyes'" class="eye-launch" @click="eyeOpen = true">{{ $t('Open detailed eye explorer · {count} structures', { count: 63 }) }} <span class="dir-arrow" aria-hidden="true">→</span></button><div class="explorer-grid"><BodyViewer :initial-part="twinInitialPart" :selected="region" :side="patientSide" :reduced-motion="settings.reducedMotion" @select="select" @side="selectSide" @dental="openDental"/><AiSymptomAssistant v-if="chatMode === 'ai'" :state="ai.state" @send="ai.send" @authenticate="ai.authenticate" @logout="ai.logout" @reset="ai.reset(region)" @remove="ai.remove()" @side="changeSide" @consent="ai.state.processingConsent = $event"/><SymptomAssistant v-else @eye-details="eyeOpen = true" :region="region" :side="flow.side.value" :messages="messages" :options="options" :pain="pain" :step="step" :pending="pending" :error="error" :complete="complete" :can-retry="canRetry" @send="flow.send" @retry="flow.retry" @clear="flow.selectRegion(null)" @update:pain="pain = $event"/></div><AiAssessmentSummary v-if="chatMode === 'ai'" :state="ai.state" @save="ai.save" @consent="ai.state.storageConsent = $event"/><EyeSummary v-else-if="region === 'eyes'" :session="eye.session"/><template v-else><label v-if="complete" class="ai-consent demo-save-consent"><input v-model="demoConsent" type="checkbox"/>{{ $t('I consent to saving this scripted demo conversation in this browser until I delete it.') }}</label><AssessmentSummary :consent="demoConsent" :region="region" :answers="answers" :pain="pain" :complete="complete" :saved="saved" :pending="pending" @save="saveAssessment" @export="exportAssessment()"/></template></template></template>
      <PatientTwinWorkspace :reduced-motion="settings.reducedMotion" v-else-if="page === 'Patient twin'" v-model:document="patientTwin" @explore="exploreTwin" @cancer="navigate('Cancer research')"/><OverviewView v-else-if="page === 'Overview'" :reduced-motion="settings.reducedMotion" :demo="chatMode === 'demo'" :saved-count="chatMode === 'ai' ? ai.state.savedChats.length : assessments.length" @start="start" @history="navigate('Assessments')" @dental="openDental" @tour="startTour"/>
      <HealthDashboard v-if="page === 'Health dashboard'" :reduced-motion="settings.reducedMotion"/>
      <CellStrike v-if="page === 'Cell Strike'" :reduced-motion="settings.reducedMotion"/>
      <TriageGame v-if="page === 'Triage game'" :reduced-motion="settings.reducedMotion"/>
      <SurgeryGame v-if="page === 'Surgery game'" :reduced-motion="settings.reducedMotion"/>
      <SimulatorWorkspace v-if="simOpened" v-show="page === 'Twin simulator'" :active="page === 'Twin simulator'" :reduced-motion="settings.reducedMotion"/>
      <CancerReportHistory v-if="page === 'History'" :signed-in="!!ai.state.user" :refresh-key="historyKey" @analyze="navigate('Cancer research')" @sign-in="openAccount()" @guide="navigate('Cancer research')"/>
      <AiHistoryView v-if="chatMode === 'ai' && (page === 'Assessments' || page === 'History')" :state="ai.state" @open="openAiRecord" @remove="ai.remove" @explore="navigate('Body explorer')" @refresh="ai.listSaved"/><HistoryView v-else-if="page === 'Assessments' || page === 'History'" :assessments="assessments" :timeline="page === 'History'" @start="start()" @inspect="inspect" @remove="removeAssessment"/>
      <SettingsView v-else-if="page === 'Settings'" :demo="chatMode === 'demo'" :settings="settings" :saved-count="assessments.length" @update="updateSettings" @clear="dialog = 'clear'" @explore="navigate('Body explorer')"/>
      <footer class="page-footer"><span><span class="footer-dot"></span>{{ $t('Intelligent Digital Twin of the Human Body') }}</span><span>{{ $t(page === 'Cell Strike' ? 'Fictional arcade game' : page === 'Triage game' ? 'Learning game · Made-up stories' : page === 'Surgery game' ? 'Learning game · Simplified procedures' : page === 'Twin simulator' ? 'Learning game · Simplified body model' : page === 'Clinical assistant' ? 'Draft clinical decision support · Clinical review required' : page === 'Care team' ? 'Care-team research prototype · Clinical review required' : page === 'Cancer research' ? 'Experimental cancer research' : page === 'Patient twin' ? 'Patient-specific research prototype' : chatMode === 'ai' ? 'AI prototype · Clinical review required' : 'Scripted demonstration') }}<i>·</i>{{ $t('Not a medical diagnosis') }}</span></footer>
    </main>
    <nav class="bottom-nav" :aria-label="$t('Quick navigation')"><button v-for="link in quickLinks" :key="link.label" type="button" :aria-current="page === link.label ? 'page' : undefined" @click="navigate(link.label)"><AppIcon :name="link.icon" :size="22"/>{{ $t(link.short) }}</button><button type="button" :aria-expanded="mobileNav" :aria-label="$t('Open the full menu')" @click="mobileNav = !mobileNav"><AppIcon name="menu" :size="22"/>{{ $t('Menu') }}</button></nav>
    <GuidedTour v-if="tourStep !== null" :step="tourStep" @step="tourStep = $event" @close="tourStep = null"/>
    <Transition name="toast"><div v-if="toast" class="toast-message" role="status"><AppIcon name="complete" :size="19"/>{{ $t(toast) }}<button :aria-label="$t('Dismiss notification')" @click="toast = ''"><AppIcon name="x" :size="15"/></button></div></Transition>
    <AppDialog :open="dialog !== null" :title="$t(dialog === 'account' ? accountRegister ? 'Create your account' : 'Sign in to HumanTwin' : dialog === 'help' ? 'A little guidance' : dialog === 'clear' ? 'Clear local history?' : 'Your demo assessment')" @close="dialog = null">
      <template v-if="dialog === 'help'"><span class="dialog-demo-label"><AppIcon name="sparkles" :size="16"/>{{ $t('HUMANTWIN DEMONSTRATION') }}</span><button type="button" class="button-primary help-tour-button" @click="startTour"><AppIcon name="overview" :size="18"/>{{ $t('Take the guided tour') }}</button><p v-if="chatMode === 'ai'">{{ $t('The AI assistant uses the Laravel API and Python service. Answers are processed by the configured AI provider only when enabled. Saving requires separate consent. Warning rules are drafts and require clinical review before patient use.') }}</p><p v-else>{{ $t('Explore the body and record a simulated symptom conversation. This frontend uses local mock data and scripted responses. It does not provide medical advice or a real diagnosis.') }}</p><ol class="help-steps"><li><strong>{{ $t('Choose a body area.') }}</strong> {{ $t('Click the body or use the area buttons beneath it. Dental pain and Braces & bite open the dental studio.') }}</li><li><strong>{{ $t('Find your view.') }}</strong> {{ $t('Switch between 2D and 3D. Drag the 3D body to rotate; scroll or use + / − to zoom. Arrow keys rotate a focused 3D viewer.') }}</li><li><strong>{{ $t('Describe how you feel.') }}</strong> {{ $t('Choose an answer or type your own. Adjust pain from 1 to 10.') }}</li><li><strong>{{ $t('Keep your summary.') }}</strong> {{ $t('Finish the conversation to save it locally or export JSON. New assessment starts over.') }}</li></ol><p class="dialog-muted">{{ $t('The scripted demo does not call the AI provider. The textured human avatar is supplied by Microsoft Rocketbox under the MIT license. It is not a clinical anatomical model.') }}</p><button class="button-primary" @click="dialog = null">{{ $t('Got it') }}<AppIcon name="check" :size="16"/></button></template>
      <template v-else-if="dialog === 'account'">
        <p>{{ $t(page === 'Clinical assistant' ? 'Sign in to start a private clinical assessment. Nothing is saved without your separate consent.' : page === 'Care team' ? 'Sign in to start a private care-team conversation. Nothing is saved without your separate consent.' : page === 'Cancer research' ? 'Sign in to run configured local cancer research models. Image processing requires separate permission in the workspace.' : 'Use your account for local tooth detection and your private teaching set.') }}</p>
        <form class="ai-auth account-auth" @submit.prevent="submitAccount">
          <label>{{ $t('Email') }}<input v-model="accountEmail" type="email" autocomplete="username" required maxlength="254"/></label>
          <label>{{ $t('Password') }}<input v-model="accountPassword" type="password" :autocomplete="accountRegister ? 'new-password' : 'current-password'" required :minlength="accountRegister ? 12 : 1" maxlength="128"/></label>
          <span v-if="accountRegister" class="account-password-hint">{{ $t('Use at least {count} characters.', { count: 12 }) }}</span>
          <p v-if="accountError" class="account-auth-error" role="alert">{{ $t(accountError) }}</p>
          <div class="account-auth-actions"><button class="button-primary" type="submit" :disabled="ai.state.authPending">{{ $t(ai.state.authPending ? 'Please wait…' : accountRegister ? 'Create account' : 'Sign in') }}</button><button class="button-secondary" type="button" :disabled="ai.state.authPending" @click="switchAccountMode">{{ $t(accountRegister ? 'Use existing account' : 'Create an account') }}</button></div>
        </form>
      </template>
      <template v-else-if="dialog === 'clear'"><p>{{ $t('This removes all saved assessments from this browser and this session. Your current conversation will stay open.') }}</p><div class="dialog-actions"><button class="button-secondary" @click="dialog = null">{{ $t('Keep history') }}</button><button class="button-danger" @click="clearHistory">{{ $t('Clear history') }}</button></div></template>
      <template v-else-if="inspected"><span class="dialog-demo-label">{{ $t('SCRIPTED DEMONSTRATION · NOT A DIAGNOSIS') }}</span><h3 class="assessment-dialog-area"><AppIcon :name="inspected.region" :size="24"/>{{ $t(getRegion(inspected.region).label) }}</h3><dl class="assessment-details"><div><dt>{{ $t('Symptoms') }}</dt><dd>{{ $t(inspected.answers.symptom) }}</dd></div><div><dt>{{ $t('Location') }}</dt><dd>{{ $t(inspected.answers.location) }}</dd></div><div><dt>{{ $t('First noticed') }}</dt><dd>{{ $t(inspected.answers.onset) }}</dd></div><div><dt>{{ $t('Pattern') }}</dt><dd>{{ $t(inspected.answers.character) }}</dd></div><div><dt>{{ $t('Pain level') }}</dt><dd>{{ $t('{pain} out of 10', { pain: inspected.pain }) }}</dd></div></dl><button class="button-primary" @click="exportAssessment(inspected)"><AppIcon name="download" :size="16"/>{{ $t('Export JSON') }}</button></template>
    </AppDialog>
  </div>
</template>
<style scoped>
.header-sign-in{min-height:36px;padding:0 12px;font-size:12px;white-space:nowrap}
.profile-dropdown .account-email{overflow-wrap:anywhere}
.account-auth{margin-bottom:0}
.account-auth-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.account-password-hint{font-size:12px;color:#63748a}
.account-auth .account-auth-error{margin:0;color:#a33a32;font-size:13px;line-height:1.6}
@media(max-width:480px){.header-sign-in{min-height:34px;padding:0 9px;font-size:11px}.account-auth-actions>button{width:100%}}
/* Header fit: labels never wrap; lower-priority items collapse before anything is pushed off screen (any language). */
.topbar .header-toggle,.topbar .demo-badge,.topbar .header-sign-in,.topbar .profile-button{white-space:nowrap}
.topbar .product-title{min-width:0;overflow:hidden;text-overflow:ellipsis}
.topbar .header-actions{flex-shrink:0}
@media(max-width:1480px){.topbar .header-toggle .toggle-label{display:none}.topbar .header-toggle{padding:4px 10px}}
@media(max-width:1280px){.topbar .product-title,.topbar .header-divider{display:none}}
@media(max-width:1100px){.topbar .demo-badge{display:none}}
@media(max-width:860px){.topbar .profile-button>span:not(.profile-avatar){display:none}}
@media(max-width:600px){.topbar .help-button,.topbar .header-sign-in{display:none}}
@media(max-width:420px){.topbar .brand>span{display:none}}
</style>
