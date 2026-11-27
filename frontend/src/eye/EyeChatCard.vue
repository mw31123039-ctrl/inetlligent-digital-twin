<script setup lang="ts">
import { inject } from 'vue'
import { createEyeContext,eyeContextKey } from './context'
import EyeInterview from './EyeInterview.vue'
import { t } from '../i18n'
const sideNames:Record<string,string>={left:'left eye',right:'right eye',both:'both eyes'}
const eye=inject(eyeContextKey)||createEyeContext()
defineEmits<{details:[]}>()
</script>
<template><div class="panel eye-inline-assistant" :dir="eye.session.locale==='en'?'ltr':'rtl'" :lang="eye.session.locale" tabindex="-1" data-testid="inline-eye-assistant">
 <div class="eye-inline-context"><span>{{t(eye.session.model_side==='left'?'Left eye model':'Right eye model')}} · {{eye.session.reported.laterality==='unknown'?t('reported side not set'):t('reported: {side}',{side:t(sideNames[String(eye.session.reported.laterality)]??String(eye.session.reported.laterality))})}}</span><button @click="$emit('details')">{{t('3D anatomy & saved summary')}} ↗</button></div>
 <EyeInterview :session="eye.session" :acknowledged="eye.acknowledged.value" compact @answer="eye.answer" @acknowledge="eye.acknowledged.value=$event" @reset="eye.reset"/>
 <p v-if="eye.error.value" class="eye-error" role="alert">{{t(eye.error.value)}}</p>
</div></template>
