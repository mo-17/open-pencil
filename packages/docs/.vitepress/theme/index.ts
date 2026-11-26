import TwoslashFloatingVue from '@shikijs/vitepress-twoslash/client'
import { inBrowser } from 'vitepress'
import DefaultTheme from 'vitepress/theme'

import SdkCard from './components/SdkCard.vue'
import SdkCardGroup from './components/SdkCardGroup.vue'
import SdkComponentAPI from './components/SdkComponentAPI.vue'
import SdkDataTable from './components/SdkDataTable.vue'
import SdkEventsTable from './components/SdkEventsTable.vue'
import SdkField from './components/SdkField.vue'
import SdkFieldGroup from './components/SdkFieldGroup.vue'
import SdkPropsTable from './components/SdkPropsTable.vue'
import SdkRelatedLinks from './components/SdkRelatedLinks.vue'
import SdkSlotsTable from './components/SdkSlotsTable.vue'
import GuideImage from './guide/GuideImage.vue'
import GuideLegend from './guide/GuideLegend.vue'
import GuidePair from './guide/GuidePair.vue'
import Keys from './guide/Keys.vue'

import './tailwind.css'
import './vars.css'
import Layout from './Layout.vue'

import '@shikijs/vitepress-twoslash/style.css'
import { createLocaleNavigationGuard } from './locale-navigation'
import { movedSection } from './moved-sections'

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app, router }) {
    if (inBrowser) {
      router.onBeforeRouteChange = createLocaleNavigationGuard(
        router.onBeforeRouteChange,
        window.location
      )
      const moved = movedSection(location.pathname, location.hash)
      if (moved) location.replace(moved)
    }
    app.use(TwoslashFloatingVue)
    app.component('GuideImage', GuideImage)
    app.component('GuideLegend', GuideLegend)
    app.component('GuidePair', GuidePair)
    app.component('Keys', Keys)
    app.component('SdkCard', SdkCard)
    app.component('SdkCardGroup', SdkCardGroup)
    app.component('SdkComponentAPI', SdkComponentAPI)
    app.component('SdkDataTable', SdkDataTable)
    app.component('SdkEventsTable', SdkEventsTable)
    app.component('SdkField', SdkField)
    app.component('SdkFieldGroup', SdkFieldGroup)
    app.component('SdkPropsTable', SdkPropsTable)
    app.component('SdkRelatedLinks', SdkRelatedLinks)
    app.component('SdkSlotsTable', SdkSlotsTable)
  }
}
