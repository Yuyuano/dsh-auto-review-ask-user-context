/**
 * Client half: a Settings section with switches for the two grant channels.
 *
 * The page follows the Host row's volatile form (`ctx.configForms`) and writes
 * only through it. The Host validates the schema and persists the profile
 * patch; no setting is stored in browser state.
 */

window.__ModuleLoader__.load({
  id: 'dsh-auto-review-ask-user-context',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useState, useSyncExternalStore } = React

    const NS = 'autoReviewAskUserContext'
    const SECTION_ID = 'auto-review-ask-user-context'
    const ENTRY_CANDIDATES = ['include:auto-review-ask-user-context', 'auto-review-ask-user-context']

    const messages = {
      zh: {
        title: '自动审查用户答复',
        intro: '选择本插件把哪些用户授权补进 Auto review 评审批次。两个通道默认开启；修改立即保存，并应用于这个 profile 的所有会话。',
        answersLabel: 'ask_user_question 的回答',
        answersDescription: '把用户对 ask_user_question 的回答补进紧随其后的评审批次。',
        approvalsLabel: '审批弹窗的「允许一次」',
        approvalsDescription: '把用户在审批弹窗点过「允许一次」的调用补进评审批次。该批准只覆盖当次调用。',
        loading: '正在读取设置…',
        unavailable: '当前 profile 未提供这项设置；插件仍按默认值（两个通道都开启）运行。',
        readOnly: '当前 profile 不允许修改插件设置。',
        saveFailed: '保存失败，请重试。',
      },
      en: {
        title: 'Auto review user answers',
        intro: 'Choose which user authorizations this bundle adds to the Auto review reviewer context. Both channels are on by default; changes save immediately and apply to every session in this profile.',
        answersLabel: 'ask_user_question answers',
        answersDescription: 'Add the answer the user gave to the call immediately above the review request.',
        approvalsLabel: 'One-time approval grants',
        approvalsDescription: 'Add a call the user approved with "Allow once" in the approval prompt. The approval covers only that exact call.',
        loading: 'Loading settings…',
        unavailable: 'These settings are not served by this profile; the plugin still runs with both channels on by default.',
        readOnly: 'This profile does not allow changing plugin settings.',
        saveFailed: 'Could not save the setting. Please try again.',
      },
    }

    const CSS = `
      .dsh-arac-settings { max-width: 760px; padding: 26px 28px 32px; }
      .dsh-arac-settings h2 { margin: 0 0 8px; font-size: 20px; font-weight: 600; line-height: 1.3; }
      .dsh-arac-settings .dsh-arac-intro { margin: 0; font-size: 13px; line-height: 1.7; opacity: .68; }
      .dsh-arac-settings .dsh-arac-card { margin-top: 20px; border: 1px solid rgba(127,127,127,.28); border-radius: 14px; overflow: hidden; }
      .dsh-arac-settings .dsh-arac-row { display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 17px 20px; }
      .dsh-arac-settings .dsh-arac-row + .dsh-arac-row { border-top: 1px solid rgba(127,127,127,.22); }
      .dsh-arac-settings .dsh-arac-copy { min-width: 0; }
      .dsh-arac-settings .dsh-arac-label { display: block; margin: 0 0 5px; font-size: 14px; font-weight: 600; }
      .dsh-arac-settings .dsh-arac-desc { margin: 0; font-size: 12px; line-height: 1.6; opacity: .64; }
      .dsh-arac-settings .dsh-arac-switch { flex: none; position: relative; box-sizing: border-box; width: 46px; height: 26px; padding: 3px; border: 0; border-radius: 999px; background: rgba(127,127,127,.5); cursor: pointer; transition: background .15s ease; }
      .dsh-arac-settings .dsh-arac-switch[aria-checked="true"] { background: #3b82f6; }
      .dsh-arac-settings .dsh-arac-switch:disabled { cursor: default; opacity: .55; }
      .dsh-arac-settings .dsh-arac-knob { display: block; box-sizing: border-box; width: 20px; height: 20px; border-radius: 50%; background: #fff; transition: transform .15s ease; }
      .dsh-arac-settings .dsh-arac-switch[aria-checked="true"] .dsh-arac-knob { transform: translateX(20px); }
      .dsh-arac-settings .dsh-arac-note { margin: 14px 2px 0; font-size: 12px; line-height: 1.6; opacity: .64; }
      .dsh-arac-settings .dsh-arac-error { margin: 12px 2px 0; font-size: 12px; color: #dc2626; }
    `

    /** One stable external store around the shared configForms controller. */
    function createFormStore(forms) {
      let form
      let unsubscribe = null
      let snapshot = { status: 'loading', value: undefined, writable: false }
      const listeners = new Set()
      const notify = () => {
        for (const listener of [...listeners]) listener()
      }
      const update = () => {
        snapshot = form === undefined
          ? { status: 'loading', value: undefined, writable: false }
          : form.getSnapshot()
        notify()
      }
      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        getSnapshot() {
          return snapshot
        },
        attach(next) {
          if (unsubscribe !== null) unsubscribe()
          form = next
          unsubscribe = form.subscribe(update)
          update()
        },
        detach() {
          if (unsubscribe !== null) unsubscribe()
          unsubscribe = null
          form = undefined
          update()
        },
        markUnavailable() {
          if (form !== undefined || snapshot.status !== 'loading') return
          snapshot = { status: 'unavailable', value: undefined, writable: false }
          notify()
        },
        async set(field, value) {
          return form === undefined ? false : form.set(field, value)
        },
      }
    }

    function SettingsSection({ close }) {
      const [busy, setBusy] = useState(null)
      const [error, setError] = useState(null)
      const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
      const localeSnapshot = useSyncExternalStore(store.localeSubscribe, store.localeSnapshot)
      void localeSnapshot
      void close
      useEffect(() => {
        if (snapshot.status !== 'loading') return
        const timer = setTimeout(() => store.markUnavailable(), 5000)
        return () => clearTimeout(timer)
      }, [snapshot.status])
      const value = snapshot.value !== null && typeof snapshot.value === 'object' ? snapshot.value : {}
      const ready = snapshot.status === 'ready'
      const writable = ready && snapshot.writable === true

      const toggle = useCallback(async (field) => {
        if (busy !== null || !writable) return
        setError(null)
        setBusy(field)
        try {
          const accepted = await store.set(field, !(value[field] !== false))
          if (!accepted) setError(t('saveFailed'))
        } catch {
          setError(t('saveFailed'))
        } finally {
          setBusy(null)
        }
      }, [busy, writable, value])

      const row = (field, label, description) => {
        const checked = value[field] !== false
        return h('div', { className: 'dsh-arac-row' },
          h('div', { className: 'dsh-arac-copy' },
            h('span', { className: 'dsh-arac-label' }, t(label)),
            h('p', { className: 'dsh-arac-desc' }, t(description))),
          h('button', {
            type: 'button',
            className: 'dsh-arac-switch',
            role: 'switch',
            'aria-checked': checked,
            'aria-label': t(label),
            disabled: busy !== null || !writable,
            onClick: () => toggle(field),
          }, h('span', { className: 'dsh-arac-knob' })))
      }

      return h('div', { className: 'dsh-arac-settings' },
        h('style', null, CSS),
        h('h2', null, t('title')),
        h('p', { className: 'dsh-arac-intro' }, t('intro')),
        snapshot.status === 'loading'
          ? h('p', { className: 'dsh-arac-note' }, t('loading'))
          : snapshot.status === 'unavailable'
            ? h('p', { className: 'dsh-arac-note' }, t('unavailable'))
            : h('div', { className: 'dsh-arac-card' },
                row('answers', 'answersLabel', 'answersDescription'),
                row('approvals', 'approvalsLabel', 'approvalsDescription')),
        ready && !snapshot.writable ? h('p', { className: 'dsh-arac-note' }, t('readOnly')) : null,
        error !== null ? h('p', { className: 'dsh-arac-error', role: 'alert' }, error) : null)
    }

    function SettingsIcon({ size = 20 }) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        'aria-hidden': true,
      },
        h('path', {
          d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.6 3.4A.9.9 0 0 1 4 18.7V5.5Z',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M8.6 9.4l2.2 2.2 4.4-4.4',
          stroke: '#10B981',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }))
    }

    let store
    let t

    function apply(ctx) {
      const locale = ctx.locale
      ctx.effect(() => locale.register(NS, messages))
      t = locale.bind(NS)
      const forms = ctx.configForms
      store = createFormStore(forms)
      store.localeSubscribe = listener => locale.subscribe(listener)
      store.localeSnapshot = () => locale.getSnapshot()

      ctx.effect(() => forms.whileServed(ENTRY_CANDIDATES, (served) => {
        const namespace = ENTRY_CANDIDATES.find(candidate => served.has(candidate))
          ?? [...served].find(candidate => candidate.endsWith(`:${SECTION_ID}`))
        if (namespace === undefined) return () => {}
        store.attach(forms.get(namespace))
        return () => store.detach()
      }), 'auto-review-ask-user-context: settings namespace')

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: SECTION_ID,
        order: 60,
        label: () => t('title'),
      }, SettingsSection))

      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: SECTION_ID,
      }, SettingsIcon))
    }

    return { inject: ['slots', 'locale', 'configForms'], apply }
  },
})
