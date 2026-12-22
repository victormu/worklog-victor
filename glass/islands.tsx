// Bridge between the plain-JS app and the Liquid Glass kit (glass/kit, copied verbatim).
// app.js writes normal HTML; anything inside [data-island="<kind>"] is upgraded here to the
// matching glass component, reading its label, options and data-* from that HTML. If this file
// fails to load, or WebGL2 is missing, the plain controls stay and keep working.
import morphdom from 'morphdom'
import { useEffect, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'

import { GlassActionButton } from './kit/glass-action-button'
import { GlassButton } from './kit/glass-button'
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupText } from './kit/glass-button-group'
import { GlassDialog, GlassDialogContent } from './kit/glass-dialog'
import { GlassLens } from './kit/glass-lens'
import { GlassSelect } from './kit/glass-select'
import { GlassSlideToConfirm } from './kit/glass-slide-to-confirm'
import { GlassTabs } from './kit/glass-tabs'
import { GlassToaster, toast as showToast } from './kit/glass-toast'

type Handler = () => unknown
const handlers: Record<string, Handler> = {}
const run = (name = '') => handlers[name]?.()

const ACCENT = 'bg-(--accent) text-(--on-accent)'

/** data-*, aria-label and disabled of a plain button, so the app's delegated click handler still finds them. */
function attrs(el: Element) {
  const kept = [...el.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'aria-label')
  return { ...Object.fromEntries(kept.map((a) => [a.name, a.value])), disabled: el.hasAttribute('disabled') }
}

function Button({ source }: { source: HTMLElement }) {
  const el = source.querySelector('button')!
  const tinted = el.matches('.primary, .go')
  return (
    <GlassButton
      {...attrs(el)}
      type={el.type as 'button' | 'submit'}
      size={el.matches('.big') ? 'xl' : 'md'}
      material={tinted ? 'tinted' : 'clear'}
      className={`${tinted ? ACCENT : ''} ${el.matches('.big') ? 'min-w-52' : ''}`}
    >
      {el.textContent!.trim()}
    </GlassButton>
  )
}

function Action({ source }: { source: HTMLElement }) {
  const el = source.querySelector('button')!
  const tinted = el.matches('.primary')
  return (
    <GlassActionButton
      material={tinted ? 'tinted' : 'clear'}
      className={tinted ? ACCENT : ''}
      onAction={() => run(el.dataset.action)}
      pendingLabel={source.dataset.pending}
      successLabel={source.dataset.success}
      errorLabel={source.dataset.error}
      resetAfter={2200}
    >
      {el.textContent!.trim()}
    </GlassActionButton>
  )
}

function Slide({ source }: { source: HTMLElement }) {
  const el = source.querySelector('button')!
  return (
    <GlassSlideToConfirm
      size="lg"
      fillClassName={ACCENT}
      onConfirm={() => run(el.dataset.action)}
      pendingLabel={source.dataset.pending}
      successLabel={source.dataset.success}
      errorLabel={source.dataset.error}
    >
      {source.dataset.label ?? el.textContent!.trim()}
    </GlassSlideToConfirm>
  )
}

function Select({ source }: { source: HTMLElement }) {
  const el = source.querySelector('select')!
  const label = source.dataset.label ?? ''
  return (
    <GlassSelect
      label={source.hasAttribute('data-hide-label') ? <span className="sr-only">{label}</span> : label}
      options={[...el.options].map((o) => ({ value: o.value, label: o.text }))}
      value={el.value}
      onValueChange={(value) => {
        if (value === null || value === el.value) return
        el.value = value
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }}
      className={source.hasAttribute('data-hide-label') ? 'gap-0!' : 'w-full!'}
    />
  )
}

function Group({ source }: { source: HTMLElement }) {
  return (
    <GlassButtonGroup material="clear" aria-label={source.dataset.label}>
      {[...source.querySelectorAll('button, .num')].map((el, i) =>
        el.matches('button') ? (
          <GlassButtonGroupItem key={i} {...attrs(el)}>
            {el.textContent!.trim()}
          </GlassButtonGroupItem>
        ) : (
          <GlassButtonGroupText key={i} className="min-w-48 tabular-nums opacity-100!">
            {el.textContent!.trim()}
          </GlassButtonGroupText>
        ),
      )}
    </GlassButtonGroup>
  )
}

function Tabs({ source }: { source: HTMLElement }) {
  const items = [...source.querySelectorAll<HTMLElement>('button')]
  return (
    <GlassTabs
      aria-label={source.dataset.label ?? ''}
      value={items.find((b) => b.matches('.on'))?.dataset.value ?? null}
      options={items.map((b) => ({ value: b.dataset.value!, label: b.textContent!.trim() }))}
      onValueChange={(value) => items.find((b) => b.dataset.value === value)?.click()}
    />
  )
}

/** The sidebar: the selection travels between the views as a lens. */
function Nav({ source }: { source: HTMLElement }) {
  const items = [...source.querySelectorAll<HTMLElement>('.nav-item')]
  const active = items.find((b) => b.matches('.active'))?.dataset.view ?? null
  return (
    <div role="tablist" aria-orientation="vertical" aria-label="Navegação" data-glass-host="" className="relative isolate flex flex-col gap-0.5">
      <GlassLens value={active} orientation="vertical" />
      {items.map((b) => {
        const on = b.dataset.view === active
        return (
          <button key={b.dataset.view} type="button" role="tab" aria-selected={on} data-view={b.dataset.view} className="nav-item glass-nav">
            {on && <span aria-hidden data-glass-highlight="" className="absolute inset-0 rounded-lg bg-white dark:bg-neutral-700 [[data-glass-moving]_&]:opacity-0" />}
            {/* Stroke set as attributes: the lens paints a copy of the icon that has no stylesheet. */}
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="relative z-20"
              dangerouslySetInnerHTML={{ __html: b.querySelector('svg')!.innerHTML }}
            />
            <span className="relative z-20">{b.textContent!.trim()}</span>
          </button>
        )
      })}
    </div>
  )
}

const KINDS: Record<string, (p: { source: HTMLElement }) => ReactNode> = { button: Button, action: Action, slide: Slide, select: Select, group: Group, tabs: Tabs, nav: Nav }

/* ---------- mounting ---------- */
type Island = { root: Root; plain: HTMLElement }
const islands = new Map<HTMLElement, Island>()

/** Not `island` nor `key`: those name the host alone. */
function copyData(from: HTMLElement, to: HTMLElement) {
  for (const [k, v] of Object.entries(from.dataset)) if (k !== 'island' && k !== 'key') to.dataset[k] = v
}

function draw(host: HTMLElement) {
  const { root, plain } = islands.get(host)!
  const Kind = KINDS[host.dataset.island!]
  // A fresh object each time: the components read the DOM, so they must render again.
  const source = Object.assign(plain, {})
  root.render(<Kind source={source} key={host.dataset.island} />)
}

function mount(scope: ParentNode) {
  for (const host of scope.querySelectorAll<HTMLElement>('[data-island]')) {
    if (islands.has(host) || !KINDS[host.dataset.island!]) continue
    // The plain control stays in the document, hidden: ids, values and form fields keep working.
    const plain = document.createElement('div')
    plain.hidden = true
    copyData(host, plain)
    plain.append(...host.childNodes)
    const slot = document.createElement('div')
    slot.className = 'island-slot'
    host.append(plain, slot)
    islands.set(host, { root: createRoot(slot), plain })
    draw(host)
  }
}

function sweepRemoved() {
  for (const [host, { root }] of islands) {
    if (host.isConnected) continue
    islands.delete(host)
    root.unmount()
  }
}

/** Replaces a view. */
function replace(el: HTMLElement, html: string) {
  el.innerHTML = html
  sweepRemoved()
  mount(el)
}

/** Updates a view in place: islands stay mounted, so a lens, a list or a press finishes its motion. */
function update(el: HTMLElement, html: string) {
  const next = el.cloneNode(false) as HTMLElement
  next.innerHTML = html
  morphdom(el, next, {
    childrenOnly: true,
    getNodeKey: (n) => (n instanceof HTMLElement ? n.dataset.key || n.id || undefined : undefined),
    onBeforeElUpdated(from, to) {
      // Never overwrite what is being typed.
      if (from === document.activeElement && from.matches('input, textarea')) return false
      const island = islands.get(from as HTMLElement)
      if (!island) return true
      copyData(to as HTMLElement, island.plain)
      island.plain.replaceChildren(...to.childNodes)
      draw(from as HTMLElement)
      return false
    },
  })
  sweepRemoved()
  mount(el)
}

/* ---------- dialog and toasts ---------- */
type ModalState = { open: boolean; html: string }
let setModal: (s: (old: ModalState) => ModalState) => void = () => {}
let onModalClose: Handler = () => {}

function Chrome() {
  const [modal, set] = useState<ModalState>({ open: false, html: '' })
  useEffect(() => {
    setModal = set
  }, [])
  return (
    <>
      <GlassDialog
        open={modal.open}
        onOpenChange={(open: boolean) => {
          if (open) return
          set((m) => ({ ...m, open: false }))
          onModalClose()
        }}
      >
        <GlassDialogContent className="glass-modal w-[min(540px,calc(100%-2rem))]! p-0!" aria-label="Janela">
          <div className="modal-body" dangerouslySetInnerHTML={{ __html: modal.html }} />
        </GlassDialogContent>
      </GlassDialog>
      <GlassToaster side="bottom" align="end" title="Avisos" labels={{ less: 'Recolher', clear: 'Limpar' }} />
    </>
  )
}

const chrome = document.createElement('div')
chrome.className = 'no-print'
document.body.append(chrome)
flushSync(() => createRoot(chrome).render(<Chrome />))

const api = {
  handlers,
  mount,
  replace,
  update,
  /** Reads the plain controls of a persistent island again (the sidebar). */
  refresh: (host: HTMLElement) => islands.has(host) && draw(host),
  toast: (message: string, isError: boolean) => void (isError ? showToast.error(message, { duration: 6000 }) : showToast.success(message, { duration: 2600 })),
  openModal: (html: string) => flushSync(() => setModal(() => ({ open: true, html }))),
  closeModal: () => setModal((m) => ({ ...m, open: false })),
  onModalClose: (fn: Handler) => void (onModalClose = fn),
}
declare global {
  interface Window {
    WLGlass?: typeof api
  }
}
window.WLGlass = api
