import { h, clear, ext, tel, icon, announce, copyText } from '../dom.js';
import { state, subscribe, setPersist, toggleSaved } from '../state.js';
import { isDntActive, isTelemetryEnabled, isTelemetryExitDisabled, onTelemetryChange, setTelemetryConsent } from '../telemetry.js';
import { MENTAL_HEALTH_FILTERS } from '../codes.js';
import { treatmentFinder, healthCenterFinder } from '../components/finder.js';
import { providerFinder } from '../components/providers.js';
import { locationPicker } from '../components/locationPicker.js';
import { treatmentCard, healthCenterCard, providerCard, treatmentText, healthCenterText, providerText } from '../components/facilityCard.js';
import { telehealthList } from '../components/reach.js';
import { stateHref, stateSections } from '../components/stateResources.js';
import { regionsApi } from '../regionsApi.js';
import { offlineSupported, isOfflineSaved, saveOffline, wipeOfflineCopy } from '../offline.js';
import { HOTLINES } from '../content/hotlines.js';
import { t, tp } from '../i18n.js';
import { pageHeader, section, p, ul, strong, resourceList, hotlineGrid, pathCard, emergencyCallout } from './common.js';
import { treatmentView, PRESETS } from './treatment.js';

export { treatmentView, PRESETS };

// ---------------------------------------------------------------- Offline opt-in card
export function offlineControlCard() {
  if (!offlineSupported()) return null;
  const box = h('input', { type: 'checkbox', id: 'offline-toggle' });
  const status = h('small', null,
    t('offline.hint', 'Off by default. Saves overdose steps, support lines, and clinical guides on this device so they open without signal. Quick exit always erases it.'));

  isOfflineSaved().then((saved) => { box.checked = saved; }).catch(() => {});

  box.addEventListener('change', async () => {
    box.disabled = true;
    try {
      if (box.checked) {
        status.textContent = t('offline.saving', 'Saving for offline use…');
        await saveOffline();
        status.textContent = t('offline.saved', 'Saved on this device for offline use. Quick exit erases it.');
        announce(status.textContent);
      } else {
        await wipeOfflineCopy();
        status.textContent = t('offline.removed', 'Offline copy removed from this device.');
        announce(status.textContent);
      }
    } catch {
      box.checked = false;
      status.textContent = t('offline.failed', 'Could not save for offline use in this browser.');
      announce(status.textContent);
    } finally {
      box.disabled = false;
    }
  });

  return h('div', { class: 'card persist' },
    h('label', { class: 'check' }, box,
      h('span', null, t('offline.label', 'Save overdose steps and support lines for offline use'), status)),
  );
}

// ---------------------------------------------------------------- Topic search
// A small search over the care-tools catalog (views/tools.js), loaded on first
// use so the home page stays light. What is typed stays in the input and in
// memory: it is never sent, stored, or added to the address bar.
let topicsModule = null;
const loadTopics = () => {
  topicsModule ??= import('./tools.js').catch((err) => { topicsModule = null; throw err; });
  return topicsModule;
};

export const TOPIC_SEARCH_LIMIT = 8;

export function topicSearch({ idPrefix, title }) {
  const ids = { input: `${idPrefix}-input`, hint: `${idPrefix}-hint`, results: `${idPrefix}-results`, title: `${idPrefix}-title` };
  const input = h('input', {
    id: ids.input, type: 'search', autocomplete: 'off', spellcheck: 'false', maxlength: '200',
    'aria-describedby': ids.hint, 'aria-controls': ids.results,
  });
  const status = h('p', { class: 'topic-search-status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const list = h('ul', { class: 'topic-search-results', id: ids.results, hidden: true });
  const more = h('p', { class: 'topic-search-more', hidden: true });
  let seq = 0;

  async function update() {
    const query = input.value.slice(0, 200).trim();
    const mine = ++seq;
    if (query.length < 2) {
      clear(list); clear(more);
      list.hidden = true; more.hidden = true;
      status.textContent = '';
      return;
    }
    let topics;
    try {
      topics = await loadTopics();
    } catch {
      if (mine === seq) status.textContent = t('topicSearch.unavailable', 'Topic search is not available right now. You can browse all care tools instead.');
      return;
    }
    if (mine !== seq) return;
    const matches = topics.filterCareTools({ query });
    clear(list); clear(more);
    for (const tool of matches.slice(0, TOPIC_SEARCH_LIMIT)) {
      list.append(h('li', null, h('a', { href: tool.path }, t(tool.titleKey, tool.title))));
    }
    list.hidden = matches.length === 0;
    if (matches.length > TOPIC_SEARCH_LIMIT) {
      more.append(h('button', {
        type: 'button', class: 'btn btn-secondary',
        onclick: () => { topics.setCareToolsQuery(query); location.replace('#/tools'); },
      }, t('topicSearch.seeAll', 'See all {n} matching topics', { n: matches.length })));
    }
    more.hidden = matches.length <= TOPIC_SEARCH_LIMIT;
    status.textContent = matches.length
      ? tp('topicSearch.count', matches.length, { one: '{n} matching topic', other: '{n} matching topics' })
      : t('topicSearch.none', 'No topics match that search. Try another word, or browse all care tools.');
  }

  input.addEventListener('input', update);
  // Start loading the catalog as soon as someone shows interest.
  input.addEventListener('focus', () => { loadTopics().catch(() => {}); });

  return h('section', { class: 'card topic-search no-print', 'aria-labelledby': ids.title },
    h('h2', { id: ids.title }, title),
    h('div', { class: 'field' },
      h('label', { for: ids.input }, t('topicSearch.label', 'Search topics and guides')),
      input),
    h('p', { id: ids.hint, class: 'small muted' },
      t('topicSearch.hint', 'Try words like pregnant, Narcan, Xanax, or jail. Your search stays on this device and is not saved.')),
    status, list, more,
    h('p', { class: 'topic-search-browse' }, h('a', { href: '#/tools' }, t('home.start.browse', 'Browse all care tools and guides'))));
}

// Short links to guides for specific people and situations, so every guide
// can be reached from the home page. Add new audience or situation routes here.
export const HELP_FOR_PEOPLE = Object.freeze([
  ['perinatal', 'home.helpFor.perinatal', 'Pregnancy and new parents'],
  ['adolescent', 'home.helpFor.adolescent', 'Teens and young people'],
  ['older-adults', 'home.helpFor.olderAdults', 'Older adults'],
  ['veterans', 'home.helpFor.veterans', 'Veterans and military families'],
  ['lgbtq-care', 'home.helpFor.lgbtq', 'LGBTQ+ people'],
  ['tribal-health', 'home.helpFor.tribal', 'Native and tribal communities'],
  ['immigrant-health', 'home.helpFor.immigrant', 'Immigrants and language help'],
  ['disability-care', 'home.helpFor.disability', 'People with disabilities'],
  ['rural-health', 'home.helpFor.rural', 'Rural areas'],
  ['street-medicine', 'home.helpFor.street', 'No stable housing'],
  ['reentry', 'home.helpFor.reentry', 'After jail or prison'],
  ['workplace-rights', 'home.helpFor.workplace', 'Rights at work'],
]);

export const HELP_FOR_CONCERNS = Object.freeze([
  ['alcohol-care', 'home.helpFor.alcohol', 'Alcohol'],
  ['stimulant-care', 'home.helpFor.stimulants', 'Meth, cocaine, and other stimulants'],
  ['post-overdose', 'home.helpFor.postOverdose', 'After an overdose'],
  ['wound-care', 'home.helpFor.wounds', 'Wounds and infections'],
  ['family-support', 'home.helpFor.family', 'Helping a loved one (CRAFT)'],
  ['recovery-support', 'home.helpFor.recovery', 'Life after treatment'],
  ['overdose-loss', 'home.helpFor.overdoseLoss', 'After an overdose death'],
]);

function helpForList(id, title, links) {
  return h('div', { class: 'help-for-group' },
    h('h3', { id }, title),
    h('ul', { class: 'help-for-list', 'aria-labelledby': id },
      links.map(([route, key, label]) => h('li', null, h('a', { href: `#/${route}` }, t(key, label))))));
}

function helpForSection() {
  return h('details', { class: 'help-for-disclosure' },
    h('summary', null, t('home.helpFor.title', 'Help for your situation')),
    helpForList('help-for-people', t('home.helpFor.people', 'For people and circumstances'), HELP_FOR_PEOPLE),
    helpForList('help-for-concerns', t('home.helpFor.concerns', 'For specific concerns'), HELP_FOR_CONCERNS),
    h('a', { class: 'path-sublink', href: '#/family-support' },
      t('home.start.supporter.craft', 'Family guide: how to help a loved one with CRAFT')));
}

// ---------------------------------------------------------------- Home
/**
 * Keep emergency help, nearby treatment, and someone to talk to together
 * before the longer search and discovery tools.
 */
function quickHelp() {
  const samhsa = HOTLINES.substanceUse.find((line) => line.id === 'samhsa').call;
  return h('section', { class: 'quick-help', 'aria-labelledby': 'quick-help-title' },
    h('h2', { id: 'quick-help-title' }, t('home.quick.title', 'Get help now')),
    h('ul', { class: 'quick-grid' },
      h('li', { class: 'quick-card quick-emergency' },
        h('h3', { class: 'quick-title' }, icon('alert'), t('common.emergency.title', 'Someone not breathing or won’t wake up?')),
        h('p', null, t('common.emergency.body', {
          text: 'Call 911, give naloxone if you have it, and follow the step-by-step guide.',
          plain: 'Call 911. Give naloxone if you have it. Then follow the steps.',
        })),
        h('p', { class: 'actions' },
          tel('911', [icon('phone'), t('common.call911', 'Call 911')], { class: 'btn btn-emergency' }),
          h('a', { class: 'btn home-text-action', href: '#/overdose' }, t('common.emergency.steps', 'Overdose response steps')),
          tel('988', [icon('phone'), t('home.quick.988', 'Crisis line 988')], { class: 'btn home-text-action' }),
        ),
      ),
      h('li', { class: 'quick-card' },
        h('h3', { class: 'quick-title' }, icon('search'), t('home.quick.find.title', 'Find treatment near me')),
        h('p', null, t('home.quick.find.body', {
          text: 'Licensed programs from SAMHSA’s national directory, including medication for opioid and alcohol use.',
          plain: 'See licensed places near you that help with drugs or alcohol, including places that give medicine.',
        })),
        h('p', { class: 'actions' },
          h('a', { class: 'btn home-text-action', href: '#/treatment' }, t('home.quick.find.cta', 'Search near me'), icon('chevron'))),
      ),
      h('li', { class: 'quick-card' },
        h('h3', { class: 'quick-title' }, icon('message'), t('home.quick.talk.title', 'Talk to someone')),
        h('p', null, t('home.quick.talk.body', {
          text: 'SAMHSA National Helpline: free, confidential, 24/7, in English and Spanish. They can help you find local care.',
          plain: 'Call the free SAMHSA Helpline any time, day or night. It is private. You can talk in English or Spanish.',
        })),
        h('p', { class: 'actions' },
          tel(samhsa.number, [icon('phone'), samhsa.label], { class: 'btn home-text-action' }),
          h('a', { class: 'btn home-text-action', href: '#/crisis' }, t('home.quick.talk.all', 'All support lines'))),
      ),
    ),
  );
}

export function homeView() {
  const go = (href) => () => location.replace(href);
  return h('div', { class: 'view view-home' },
    h('section', { class: 'hero home-hero', 'aria-labelledby': 'page-title' },
      h('div', { class: 'home-hero-copy' },
        h('h1', { id: 'page-title', tabindex: '-1' },
          t('home.hero.heading', 'Find care that'), ' ',
          h('em', null, t('home.hero.emphasis', 'fits your life.'))),
        h('p', { class: 'lede' },
          t('home.hero.lede', {
            text: 'Search licensed addiction treatment, clinical care navigation, medication guides, harm reduction tools, and low-cost health care near you. Free and private, with no sign-up or ads. Usage stats are optional and off by default.',
            plain: 'Find help for drug or alcohol use, ways to stay safer, and low-cost health care near you. It is free and private. No sign-up, no ads. Usage stats are off unless you choose to share them.',
          })),
        h('div', { class: 'home-hero-links' },
          h('a', { class: 'btn btn-primary', href: '#/treatment' }, t('app.nav.treatment', 'Find treatment'), icon('chevron')),
          h('a', { class: 'btn home-text-action', href: '#/tools' }, t('app.nav.tools', 'Care tools')))),
      h('div', { class: 'home-hero-art' },
        h('img', { src: '/harbor.svg', width: 640, height: 480, alt: '', fetchpriority: 'high' })),
    ),
    quickHelp(),
    section('start-here', t('home.start.title', 'Start with what you need today'),
      h('div', { class: 'path-grid' },
        pathCard({ href: '#/match', iconName: 'search',
          title: t('tools.item.match.title', 'Find care that fits'),
          desc: t('tools.item.match.description', 'Compare treatment options, payment information, distance, and questions to ask before an appointment.') }),
        pathCard({ href: '#/guided', iconName: 'compass',
          title: t('tools.item.guided.title', 'Help me choose where to start'),
          desc: t('tools.item.guided.description', 'Follow short, optional questions to find relevant resources. Your answers stay on this device.') }),
        pathCard({ href: '#/overdose', iconName: 'alert', tone: 'warm',
          title: t('tools.item.overdose.title', 'Overdose response'),
          desc: t('tools.item.overdose.description', 'Open emergency steps and the optional response timer. Call 911 for a suspected overdose.') }),
        pathCard({ href: '#/plan', iconName: 'clipboard',
          title: t('tools.item.plan.title', 'Safety plan and first appointment'),
          desc: t('tools.item.plan.description', 'Prepare questions, explore what a first visit is like, and create a private plan to print.') })),
      h('p', { class: 'small' },
        h('a', { href: '#/workspace' }, t('tools.item.workspace.title', 'Care team workspace')), ' · ',
        h('a', { href: '#/tools' }, t('home.start.browse', 'Browse all care tools and guides')))),
    h('section', { class: 'hero-intro', 'aria-labelledby': 'hero-search-title' },
      h('h2', { id: 'hero-search-title' }, t('home.search.title', 'Search by location')),
      h('div', { class: 'card hero-search' },
        locationPicker(),
        h('div', { class: 'hero-actions' },
          h('button', { type: 'button', class: 'btn btn-primary', onclick: go('#/match') }, icon('search'), t('home.cta.find', 'Find treatment')),
          h('button', { type: 'button', class: 'btn home-text-action', onclick: go('#/match?start=virtual') }, t('home.cta.online', 'Explore online treatment')),
          h('button', { type: 'button', class: 'btn home-text-action', onclick: go('#/match?start=affordable') }, t('home.cta.affordable', 'Find affordable care')),
          h('button', { type: 'button', class: 'btn home-text-action home-urgent-action', onclick: go('#/crisis') }, t('home.cta.helpNow', 'Get help now')),
        ),
        h('p', { class: 'hero-more' },
          h('a', { href: '#/treatment' }, t('home.cta.directory', 'Search the full treatment directory')), ' · ',
          h('a', { href: '#/treatment?codes=NOE' }, t('home.cta.naloxone', 'Naloxone near me')), ' · ',
          h('a', { href: '#/health' }, t('home.cta.clinics', 'Low-cost clinics & VA/IHS')),
        ),
      ),
    ),
    topicSearch({ idPrefix: 'home-topic', title: t('topicSearch.homeTitle', 'Looking for something specific?') }),
    helpForSection(),
    h('section', { class: 'promises', 'aria-labelledby': 'promises-title' },
      h('h2', { id: 'promises-title' }, t('home.promises.title', 'How HarborPath works')),
      h('ul', { class: 'promise-grid' },
        h('li', null, icon('database'), h('h3', null, t('home.promise.data.title', 'Official federal & state data')),
          p(t('home.promise.data.body', 'Treatment listings come live from SAMHSA’s FindTreatment.gov. Health centers, VA, IHS, rural clinics, and hospitals come from HRSA, VA, IHS, and CMS.'))),
        h('li', null, icon('ban'), h('h3', null, t('home.promise.nopaid.title', 'No paid placement')),
          p(t('home.promise.nopaid.body', 'No ads, sponsored listings, or referral fees. We never sell leads or route calls to a private call center.'))),
        h('li', null, icon('lock'), h('h3', null, t('home.promise.privacy.title', 'Private by design')),
          p(t('home.promise.privacy.body', 'No accounts, cookies, or third-party scripts. Usage stats are optional and off by default. Your location is rounded to about 1 km before it leaves your device, HarborPath’s code does not store your searches, and answers to the clinical tools stay in your browser’s memory.'))),
        h('li', null, icon('hand'), h('h3', null, t('home.promise.meet.title', 'Meets you where you are')),
          p(t('home.promise.meet.body', 'Whether you want to stop, cut back, start medication, or just stay safer tonight, there is something here for you.'))),
      ),
    ),
  );
}

// ---------------------------------------------------------------- Health services
export function healthView({ query }) {
  const tabs = [
    { id: 'clinics', get label() { return t('health.tab.clinics', 'Low-cost health centers'); } },
    { id: 'mental', get label() { return t('health.tab.mental', 'Mental health care'); } },
    { id: 'federal', get label() { return t('health.tab.federal', 'VA, IHS, rural & emergency hospitals'); } },
  ];
  const panel = h('div', { class: 'tab-panel', role: 'tabpanel', id: 'health-panel' });
  const buttons = tabs.map((tab) => h('button', {
    type: 'button', role: 'tab', id: `health-tab-${tab.id}`, class: 'tab', 'aria-controls': 'health-panel',
    dataset: { id: tab.id }, onclick: () => show(tab.id),
    onkeydown: (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const idx = tabs.findIndex((x) => x.id === tab.id);
      const next = tabs[(idx + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      show(next.id);
      buttons.find((b) => b.dataset.id === next.id).focus();
    },
  }, tab.label));

  const initialNetwork = query.get('network') || 'va';

  function show(id, networkOverride) {
    for (const b of buttons) {
      const on = b.dataset.id === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    panel.setAttribute('aria-labelledby', `health-tab-${id}`);
    clear(panel);
    if (id === 'clinics') {
      panel.append(healthCenterFinder());
    } else if (id === 'mental') {
      panel.append(treatmentFinder({
        kind: 'mh',
        filters: MENTAL_HEALTH_FILTERS,
        noun: t('health.mentalNoun', 'mental health providers'),
      }));
    } else {
      panel.append(providerFinder({ initialKind: networkOverride || initialNetwork }));
    }
  }

  const startTab = ['clinics', 'mental', 'federal'].includes(query.get('tab')) ? query.get('tab') : 'clinics';
  show(startTab, initialNetwork);

  const openNetwork = (net) => () => {
    show('federal', net);
    document.getElementById('find-care')?.scrollIntoView({ behavior: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    document.getElementById('health-tab-federal')?.focus({ preventScroll: true });
  };

  return h('div', { class: 'view' },
    pageHeader(
      t('health.title', 'Health services'),
      t('health.lede', 'Primary care, mental health care, VA & Vet Centers, Indian Health Service, rural clinics, emergency hospitals, testing, and help paying for care.'),
    ),
    section('find-care', t('health.find.title', 'Find care near you'),
      h('div', { class: 'tabs', role: 'tablist', 'aria-label': t('health.tabs.label', 'Type of care') }, buttons),
      panel),
    section('testing', t('health.testing.title', 'HIV, hepatitis, and sexual health'),
      ul([
        [strong(t('health.hcv.lead', 'Hepatitis C is curable. ')),
          t('health.hcv.body', 'Treatment is usually pills for 8 to 12 weeks, and it works for people who currently use drugs. Anyone who has ever injected drugs should get tested. '),
          ext('https://www.cdc.gov/hepatitis-c/testing/index.html', 'CDC: Hepatitis C testing')],
        [strong(t('health.hiv.lead', 'HIV testing is free or low-cost in most areas. ')),
          ext('https://gettested.cdc.gov/', 'CDC GetTested'), ' & ',
          ext('https://locator.hiv.gov/', 'HIV.gov locator'),
          t('health.hiv.body', ' list testing sites, including free self-test kits.')],
        [strong(t('health.prep.lead', 'PrEP prevents HIV. ')),
          t('health.prep.body', 'It is a daily pill or a shot every few months (and PEP can prevent HIV if started within 72 hours after a possible exposure). Find a provider with '),
          ext('https://preplocator.org/', 'PrEP Locator'), ' / ',
          ext('https://www.hiv.gov/hiv-basics/hiv-prevention/using-hiv-medication-to-reduce-risk/pre-exposure-prophylaxis', 'HIV.gov'), '.'],
        [strong(t('health.vaccines.lead', 'Hepatitis A and B vaccines ')),
          t('health.vaccines.body', 'are recommended for people who use drugs, and community health centers can provide them alongside wound care.')],
      ]),
      p(
        h('a', { class: 'btn btn-secondary', href: '#/treatment?codes=HIVT' }, t('health.btn.hiv', 'Find treatment programs that offer HIV testing')), ' ',
        h('a', { class: 'btn btn-secondary', href: '#/treatment?codes=HCT' }, t('health.btn.hcv', 'Hepatitis C testing')),
      ),
    ),
    section('paying', t('health.paying.title', 'Paying for care & state directories'),
      p(
        t('health.paying.statePrompt', 'Looking for your state’s Medicaid behavioral health office or state-funded substance use agency? '),
        h('a', { class: 'btn btn-small btn-secondary', href: '#/states' }, icon('map'), t('health.paying.stateBtn', 'Browse all 56+ state & territory directories')),
      ),
      resourceList([
        { name: 'HealthCare.gov', href: 'https://www.healthcare.gov/', desc: t('health.pay.hcgov', 'Check whether you qualify for Medicaid or a low-cost marketplace plan. Plans must cover substance use and mental health treatment.') },
        { name: 'Medicaid', href: 'https://www.medicaid.gov/', desc: t('health.pay.medicaid', 'Covers substance use treatment, including medications for opioid use disorder. Eligibility and details vary by state.') },
        { name: 'HRSA Find a Health Center', href: 'https://findahealthcenter.hrsa.gov/', desc: t('health.pay.hrsa', 'Health centers charge on a sliding scale based on income and see everyone regardless of insurance or ID.') },
        { name: '211', href: 'https://www.211.org/', desc: t('health.pay.211', 'Free local help with housing, food, utilities, and transportation. Dial 2-1-1.') },
        { name: 'findhelp.org', href: 'https://www.findhelp.org/', desc: t('health.pay.findhelp', 'Search free and reduced-cost social services by ZIP code.') },
      ]),
    ),
    section('communities', t('health.communities.title', 'Federal & safety-net networks built into HarborPath'),
      p(t('health.communities.intro', 'Search these official federal datasets right on this page without leaving HarborPath:')),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: openNetwork('va') }, icon('shield'), t('providers.tab.va', 'VA & Vet Centers')),
        h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: openNetwork('ihs') }, icon('compass'), t('providers.tab.ihs', 'IHS & Tribal Health')),
        h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: openNetwork('rhc') }, icon('building'), t('providers.tab.rhc', 'Rural Health Clinics')),
        h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: openNetwork('er') }, icon('hospital'), t('providers.tab.er', 'Emergency Hospitals')),
      ),
      resourceList([
        { name: 'VA health care locations', href: 'https://www.va.gov/find-locations/', desc: t('health.comm.va', 'Substance use, PTSD, and mental health care for veterans, plus confidential Vet Centers.') },
        { name: 'Indian Health Service', href: 'https://www.ihs.gov/findhealthcare/', desc: t('health.comm.ihs', 'Find IHS, Tribal (638), and Urban Indian health programs and Youth Regional Treatment Centers.') },
        { name: 'NIAAA Alcohol Treatment Navigator', href: 'https://alcoholtreatment.niaaa.nih.gov/', desc: t('health.comm.niaaa', 'Find and compare alcohol treatment, including providers who prescribe FDA-approved medication.') },
      ]),
    ),
    section('lines', t('health.lines.title', 'Crisis and support lines'),
      hotlineGrid(HOTLINES.crisis),
      p(h('a', { href: '#/crisis' }, t('health.lines.all', 'See all support lines')))),
  );
}

// ---------------------------------------------------------------- States & Territories Directory (#/states and #/state/:code)
export function statesView() {
  const body = h('div', { 'aria-live': 'polite' },
    h('p', { class: 'help' }, t('reach.loading', 'Loading…')));

  regionsApi.states()
    .then(({ states }) => {
      clear(body);
      const stateItems = states.filter((s) => !['AS', 'GU', 'MP', 'PR', 'VI'].includes(s.code));
      const territoryItems = states.filter((s) => ['AS', 'GU', 'MP', 'PR', 'VI'].includes(s.code));

      const grid = (list) => h('ul', { class: 'state-grid' },
        list.map((s) => h('li', null,
          h('a', { class: 'card state-link', href: stateHref(s.code) },
            h('span', { class: 'state-name' }, s.name),
            h('span', { class: 'state-code' }, s.code)))));

      body.append(
        section('us-states', t('regions.statesHeading', 'States & District of Columbia'), grid(stateItems)),
        territoryItems.length
          ? section('us-territories', t('regions.territoriesHeading', 'U.S. territories'), grid(territoryItems))
          : null,
      );
    })
    .catch((err) => {
      clear(body).append(h('div', { class: 'callout callout-warn', role: 'alert' }, p(err.message)));
    });

  return h('div', { class: 'view' },
    pageHeader(
      t('regions.directoryTitle', 'Resources by state and territory'),
      t('regions.directoryLede', 'Find your state or territory’s substance use and mental health agency, Medicaid behavioral health contacts, statewide telehealth programs, and naloxone access links.'),
    ),
    body,
  );
}

export function stateDetailView({ code }) {
  const cleanCode = String(code ?? '').toUpperCase();
  const container = h('div', { class: 'view' },
    pageHeader(t('reach.loading', 'Loading…')));

  regionsApi.state(cleanCode)
    .then((data) => {
      document.title = `${data.region.name} · HarborPath`;
      const telehealth = data.telehealth
        ? telehealthList({ region: data.region, kind: 'sa', codes: [], headingLevel: 3 })
        : null;
      clear(container).append(
        pageHeader(
          t('regions.panelTitle', 'Resources in {state}', { state: data.region.name }),
          t('regions.statePageLede', 'State-funded treatment agency, Medicaid coverage, telehealth programs, and harm reduction resources.'),
          p(h('a', { href: '#/states' }, t('regions.backToStates', '← All states and territories'))),
        ),
        ...stateSections(data, { telehealth }),
      );
    })
    .catch(() => {
      clear(container).append(
        pageHeader(t('regions.unknownState', 'State or territory not found')),
        p(h('a', { class: 'btn btn-primary', href: '#/states' }, t('regions.browseLink', 'Browse resources by state or territory'))),
      );
    });

  return container;
}

// ---------------------------------------------------------------- Saved
function formatSavedText(item) {
  if (item.kind === 'health-center') return healthCenterText(item);
  if (item.kind === 'provider') return providerText(item);
  return treatmentText(item);
}

function renderSavedCard(item) {
  if (item.kind === 'health-center') return healthCenterCard(item, { headingLevel: 2 });
  if (item.kind === 'provider') return providerCard(item, { headingLevel: 2 });
  return treatmentCard(item, { headingLevel: 2 });
}

export function savedView() {
  const listEl = h('div', { class: 'results-list' });
  const persistBox = h('input', { type: 'checkbox', id: 'persist-toggle', checked: state.persist });
  const tools = h('div', { class: 'saved-tools' });

  function render() {
    clear(listEl);
    clear(tools);
    const items = [...state.saved.values()].sort((a, b) => b.savedAt - a.savedAt);
    if (!items.length) {
      listEl.append(h('div', { class: 'empty' }, icon('bookmark'),
        p(t('saved.empty', 'Nothing saved yet. Tap “Save” on any listing to keep it here while you compare.'))));
      return;
    }
    const copyAllBtn = h('button', {
      type: 'button', class: 'btn btn-ghost',
      onclick: async () => {
        const text = items.map(formatSavedText).join('\n\n');
        await copyText(text, {
          trigger: copyAllBtn,
          announceSuccess: t('saved.copied', 'Saved list copied'),
          announceFailure: t('common.copyUnavailable', 'Copy is not available in this browser'),
        });
      },
    }, icon('copy'), t('saved.copyAll', 'Copy all'));
    tools.append(
      h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => window.print() },
        icon('printer'), t('saved.print', 'Print list')),
      copyAllBtn,
      h('button', {
        type: 'button', class: 'btn btn-ghost',
        onclick: () => {
          for (const i of items) toggleSaved(i);
          announce(t('saved.cleared', 'Saved list cleared'));
        },
      }, icon('x'), t('saved.clear', 'Clear list')),
      h('small', { class: 'help' }, t('privacy.clipboardNote', 'Copied text stays on your clipboard after Quick exit.')),
    );
    listEl.append(...items.map(renderSavedCard));
  }

  persistBox.addEventListener('change', () => {
    setPersist(persistBox.checked);
    announce(persistBox.checked
      ? t('saved.persistOn', 'Saved list will be kept on this device')
      : t('saved.persistOff', 'Saved list will be forgotten when you close this tab'));
  });
  const unsubscribe = subscribe(() => {
    if (!listEl.isConnected) return unsubscribe();
    render();
  });
  render();

  return h('div', { class: 'view' },
    pageHeader(
      t('saved.title', 'Saved places'),
      t('saved.lede', 'A short list to compare, print, or share with someone you trust.'),
    ),
    h('div', { class: 'card persist' },
      h('label', { class: 'check' }, persistBox,
        h('span', null, t('saved.keepLabel', 'Keep my saved list on this device'),
          h('small', null, t('saved.keepHint', 'Off by default. When off, the list disappears when you close this tab. Quick exit always erases it.')))),
    ),
    tools,
    listEl,
  );
}

// ---------------------------------------------------------------- Crisis lines
export function crisisView() {
  return h('div', { class: 'view' },
    pageHeader(
      t('crisis.title', 'Talk to someone now'),
      t('crisis.lede', 'Free, confidential support. You do not have to be in crisis to call.'),
    ),
    emergencyCallout(),
    offlineControlCard(),
    section('crisis-lines', t('crisis.sec.crisis', 'Crisis and emotional support'), hotlineGrid(HOTLINES.crisis)),
    section('su-lines', t('crisis.sec.su', 'Substance use and overdose'), hotlineGrid(HOTLINES.substanceUse)),
    section('community-lines', t('crisis.sec.comm', 'Support for specific communities'), hotlineGrid(HOTLINES.communities)),
  );
}

// ---------------------------------------------------------------- Privacy
// Every statement here must stay exactly true. HarborPath's own code does not
// log searches, but requests travel as URL query strings, so the hosting
// platform's access logs can hold them with the visitor's IP address.
const ISSUES_URL = 'https://github.com/kaleblovingier/Harborpath/issues';

// ---------------------------------------------------------------- Optional usage stats
function telemetryControlCard() {
  const box = h('input', { type: 'checkbox', id: 'telemetry-toggle', 'aria-describedby': 'telemetry-description telemetry-status' });
  const status = h('small', { id: 'telemetry-status', role: 'status', 'aria-live': 'polite' });

  const refresh = () => {
    const on = isTelemetryEnabled();
    const blocked = isDntActive() || isTelemetryExitDisabled();
    box.checked = on;
    box.disabled = blocked;
    status.textContent = isDntActive()
      ? t('privacy.stats.signal', 'Usage stats are off because your browser sends Do Not Track or Global Privacy Control. This setting cannot be turned on while that signal is active.')
      : on ? t('privacy.stats.on', 'Usage stats are on.') : t('privacy.stats.off', 'Usage stats are off.');
  };
  refresh();

  box.addEventListener('change', () => {
    const saved = setTelemetryConsent(box.checked === true);
    refresh();
    if (!saved && !isDntActive()) status.textContent = t('privacy.stats.failed', 'Your browser could not save this choice. Usage stats remain off on this page.');
  });

  let wasConnected = false;
  const unsubscribe = onTelemetryChange(() => {
    if (box.isConnected) wasConnected = true;
    else if (wasConnected || document.getElementById('telemetry-toggle') !== box) {
      // Drop listeners for views that were replaced.
      unsubscribe();
      return;
    }
    refresh();
  });

  return h('div', { class: 'card persist' },
    h('label', { class: 'check' }, box,
      h('span', null, t('privacy.stats.label', 'Share optional usage stats with HarborPath'),
        h('small', { id: 'telemetry-description' }, t('privacy.stats.hint', 'Off by default. HarborPath works fully whether you turn this on or not. Turning it on sends no earlier activity.')),
        status)),
  );
}

export function privacyView() {
  return h('div', { class: 'view view-prose' },
    pageHeader(
      t('privacy.title', 'Privacy'),
      t('privacy.lede', 'Looking for help with substance use is private health information. HarborPath is built so there is very little to protect.'),
    ),
    section('collect', t('privacy.collect.title', 'What we collect'),
      ul([
        [strong(t('privacy.collect.1.lead', 'No accounts, cookies, ads, or tracking pixels. ')),
          t('privacy.collect.1.body', 'The site loads no third-party scripts, fonts, or maps. Usage stats are off unless you turn them on, as described below.')],
        [strong(t('privacy.collect.2.lead', 'Location is rounded. ')),
          t('privacy.collect.2.body', 'If you use your device’s location, it is rounded to about 1 km (0.01°) on your device before it is sent. A ZIP code or place name you type is sent to our server to look it up. HarborPath forwards treatment searches to SAMHSA’s FindTreatment.gov with a rounded location. Health center, VA, IHS, rural clinic, hospital, and ZIP lookups are answered on our own server.')],
        [strong(t('privacy.collect.3.lead', 'Our code does not log your searches. ')),
          t('privacy.collect.3.body', 'HarborPath’s own server code does not log or store search terms, ZIP codes, coordinates, or service filters. Searches are sent as part of the web address (URL query parameters), so our hosting provider (for example, Vercel) may keep standard access logs that include those addresses and your IP address. Rounded searches may be cached in server memory for up to an hour so repeat searches are fast.')],
        [strong(t('privacy.collect.4.lead', 'Clinical tools & saved places stay on your device. ')),
          t('privacy.collect.4.body', 'Your answers in the ASAM Care Navigator and Personal Safety Plan are kept in your browser’s memory and are not sent to our server. If you then search for treatment, only that search (a rounded location and service filters) is sent. Saved places stay in memory unless you choose to keep them on this device.')],
      ])),
    section('usage-stats', t('privacy.stats.title', 'Optional usage stats'),
      telemetryControlCard(),
      p(t('privacy.stats.intro', 'HarborPath does not send usage stats unless you turn on the checkbox above. Only after you opt in, your browser sends each new event to HarborPath’s own server, where an operator can see counts and recent events to learn which pages and help lines are used. The pages and help lines you use can reveal sensitive health information.')),
      h('h3', null, t('privacy.stats.fields.title', 'What is collected only if you opt in')),
      ul([
        t('privacy.stats.type', 'type: the kind of event: a page visit (pageview), a click on a phone link for a help line (hotline), or use of a tool (tool).'),
        t('privacy.stats.path', 'path: for page visits, the name of the page you open, such as home or overdose. The part of the address after a ? is not included.'),
        t('privacy.stats.labelField', 'label: for help-line clicks, which help line or phone number group you clicked (for example, 988, 911, or poison control); for tools, the tool’s identifier.'),
        t('privacy.stats.lang', 'lang: the language of the app (English or Spanish).'),
        t('privacy.stats.platform', 'platform: a general device category: desktop, mobile web browser, installed app on iPhone or iPad, or another installed app.'),
        t('privacy.stats.consent', 'consent: a yes value showing that you turned usage stats on.'),
      ]),
      p(t('privacy.stats.network', 'Like every web request, these events also reach HarborPath’s server and hosting provider with your IP address and browser type. The usage stats code does not record either one. Searches are separate from usage stats and work as described above.')),
      h('h3', null, t('privacy.stats.never.title', 'What usage stats never collect')),
      ul([
        t('privacy.stats.never.identifiers', 'Your name, email address, phone number, account, or any user or device identifier.'),
        t('privacy.stats.never.search', 'Your search terms, ZIP code, location, or service filters.'),
        t('privacy.stats.never.clinical', 'Your answers in clinical tools, assessments, or safety plans, or your saved places.'),
      ]),
      p(t('privacy.stats.never.third', 'HarborPath does not send these stats to advertisers, data brokers, or other third parties.')),
      h('h3', null, t('privacy.stats.retention.title', 'How long usage stats are kept')),
      p(t('privacy.stats.retention', 'HarborPath keeps usage stats only in server memory and does not write them to files or a database. The server adds the time each event arrived. Only the 30 most recent individual events are kept, and older ones are removed as new ones arrive. Hourly counts keep only the 24 most recent hours that had activity. Total counts remain until the server process stops or restarts, or an operator resets the stats; there is no fixed time limit for those totals. Hosting provider access logs follow the host’s own retention policy.')),
      h('h3', null, t('privacy.stats.turnoff.title', 'How to turn usage stats off')),
      p(t('privacy.stats.turnoff', 'Return to this Privacy page, linked at the bottom of every page, and uncheck “Share optional usage stats with HarborPath.” Sending stops immediately and any events still waiting in your browser are discarded. Events already received by the server remain for the period described above. Your choice is saved only in this browser’s local storage and applies to your next visits. Quick exit erases it, which turns usage stats off again.')),
      p(t('privacy.stats.dnt', 'If your browser sends Do Not Track or Global Privacy Control, HarborPath keeps usage stats off and cancels any earlier opt-in when it detects that signal. The server also discards usage stats sent without your consent or with either of these browser signals.'))),
    section('outbound', t('privacy.outbound.title', 'When you leave HarborPath'),
      p(t('privacy.outbound.body', 'Links to other sites open in a new tab without telling that site you came from HarborPath. Those sites, including map links for directions, have their own privacy practices.'))),
    section('safety', t('privacy.safety.title', 'Staying safe on a shared device'),
      ul([
        [strong(t('privacy.safety.1.lead', 'Quick exit: ')),
          t('privacy.safety.1.body', 'press the Quick exit button or the Escape key twice. HarborPath erases what it stored in this browser (its memory, local storage, saved places, language preference, usage stats choice, and any offline copy) and replaces this page with a weather site. It cannot erase your browser history, anything you copied to the clipboard, or files you downloaded or printed.')],
        t('privacy.safety.2', 'HarborPath keeps a single entry in your browser’s back history, so pressing Back after a quick exit does not return here.'),
        t('privacy.safety.filters', 'Search filters, such as a type of service, are kept out of the address bar. The name of the page you are on, such as “Find treatment,” can still appear in your history.'),
        t('privacy.safety.3', 'Your browser may still show HarborPath in its history list. For more privacy, use a private or incognito window, or clear your history afterward.'),
        t('privacy.safety.4', 'If someone may be monitoring your device, consider using a different phone or computer, such as one at a library.'),
      ]),
      offlineControlCard()),
    section('health-data', t('privacy.chd.title', 'Consumer health data privacy notice'),
      p(t('privacy.chd.intro', 'Searching for addiction treatment or other health services can reveal health information. This notice describes what actually happens to that information. It is written with Washington’s My Health My Data Act and similar state consumer health data laws in mind. It is not a claim that HarborPath complies with any particular law.')),
      h('h3', null, t('privacy.chd.collect.title', 'What is collected and where it goes')),
      ul([
        [strong(t('privacy.chd.stored.lead', 'Stored by HarborPath: nothing about you. ')),
          t('privacy.chd.stored.body', 'There are no accounts, profiles, or stored records about individuals. Our server code does not write searches to logs, files, or a database.')],
        [strong(t('privacy.chd.server.lead', 'Sent to our server with each search: ')),
          t('privacy.chd.server.body', 'the ZIP code or place name you type, or your location rounded to about 1 km on your device, plus the search distance and any service filters you choose (for example, buprenorphine or pregnancy services). Like every website, our server also receives your IP address and browser type with each request. Searches are held only in server memory: rounded searches in a cache for up to an hour, and IP addresses in a rate limiter, usually for about a minute, to prevent abuse.')],
        [strong(t('privacy.chd.samhsa.lead', 'Shared with SAMHSA’s FindTreatment.gov: ')),
          t('privacy.chd.samhsa.body', 'for treatment searches, our server sends the rounded location and service filters to FindTreatment.gov, the federal directory run by SAMHSA. Your IP address and browser details are not forwarded.')],
        [strong(t('privacy.chd.stats.lead', 'Sent only if you opt in to usage stats: ')),
          t('privacy.chd.stats.body', 'the pages you open, help-line phone links you click, tools you use, the app language, and a general device category, as described under Optional usage stats above.')],
        [strong(t('privacy.chd.host.lead', 'Kept by our hosting provider: ')),
          t('privacy.chd.host.body', 'HarborPath runs on a hosting platform (for example, Vercel). Because searches are sent as part of the web address, the host’s standard access logs may record them together with your IP address. HarborPath does not control those logs. They are kept under the host’s own retention policy.')],
        [strong(t('privacy.chd.device.lead', 'Kept on your device: ')),
          t('privacy.chd.device.body', 'your language choice, your choice about optional usage stats if you made one, and, only if you turn them on, your saved list and an offline copy of the site. Quick exit erases these.')],
      ]),
      h('h3', null, t('privacy.chd.purpose.title', 'Why it is used')),
      p(t('privacy.chd.purpose.body', 'To answer the search you asked for, keep the service running, and protect it from abuse. If you opt in to usage stats, those stats are also used to understand which pages and help lines are used.')),
      h('h3', null, t('privacy.chd.share.title', 'Selling and sharing')),
      ul([
        t('privacy.chd.share.sell', 'HarborPath does not sell consumer health data or any other data.'),
        t('privacy.chd.share.ads', 'HarborPath does not share data with advertisers or data brokers. There are no ads, third-party analytics, tracking pixels, or third-party scripts. HarborPath’s own usage stats are optional and off by default.'),
        t('privacy.chd.share.only', 'Data goes only to the places listed in this notice, and only for the purposes described here.'),
      ]),
      h('h3', null, t('privacy.chd.rights.title', 'Access and deletion requests')),
      p(t('privacy.chd.rights.body', 'You can ask what data HarborPath has about you, or ask for it to be deleted. Because HarborPath keeps no accounts and no stored records about individuals, there is normally nothing linked to you to look up or delete. Searches held in server memory expire within an hour. Hosting provider access logs are kept under the host’s retention policy. To erase what HarborPath stored in this browser, use Quick exit.')),
      h('h3', null, t('privacy.chd.contact.title', 'Contact')),
      p(t('privacy.chd.contact.body', 'To ask a question or make a privacy request, open an issue on the HarborPath project page on GitHub: '),
        ext(ISSUES_URL, 'github.com/kaleblovingier/Harborpath/issues'), '.'),
      h('div', { class: 'callout callout-warn' },
        p(strong(t('privacy.chd.contact.warnLead', 'GitHub issues are public. ')),
          t('privacy.chd.contact.warn', 'Do not post personal or health information there, such as your name, address, contact details, diagnosis, or substance use.')))),
    section('not-medical', t('privacy.medical.title', 'Not medical advice'),
      p(t('privacy.medical.body', 'HarborPath shares general information from public health and clinical sources (SAMHSA, ASAM, HRSA, CMS, VA, IHS, CDC, FDA, NIDA, and NIAAA). It is not a substitute for care from a medical professional. In an emergency, call 911.'))),
  );
}

export function notFoundView() {
  return h('div', { class: 'view' },
    pageHeader(
      t('notfound.title', 'Page not found'),
      t('notfound.lede', 'That page does not exist, but help is still here.'),
    ),
    p(h('a', { class: 'btn btn-primary', href: '#/' }, t('notfound.home', 'Go to the home page'))),
    topicSearch({ idPrefix: 'notfound-topic', title: t('topicSearch.notFoundTitle', 'Search for what you need') }),
  );
}
