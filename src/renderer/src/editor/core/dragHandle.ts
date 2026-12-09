import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

/**
 * Drag-to-reorder for top-level blocks.
 *
 * A small handle appears beside the hovered block; dropping moves the block's
 * slice before or after the target block. The move itself is a plain
 * transaction, so undo works the same as any other edit.
 */

export function moveBlock(
  state: EditorState,
  from: number,
  to: number,
  target: number,
): Transaction | null {
  if (from >= to) return null
  if (target >= from && target <= to) return null // dropping inside itself
  const slice = state.doc.slice(from, to)
  const tr = state.tr.delete(from, to)
  const insertAt = target > to ? target - (to - from) : target
  if (insertAt < 0 || insertAt > tr.doc.content.size) return null
  tr.replace(insertAt, insertAt, slice)
  return tr.scrollIntoView()
}

interface HoveredBlock {
  from: number
  to: number
}

const dragHandleKey = new PluginKey('shizhiDragHandle')

export function createDragHandlePlugin(): Plugin {
  return new Plugin({
    key: dragHandleKey,
    view(view) {
      const handle = document.createElement('div')
      handle.className = 'shizhi-drag-handle'
      handle.setAttribute('aria-hidden', 'true')
      handle.innerHTML = '<svg viewBox="0 0 8 14" width="8" height="14"><circle cx="2" cy="2" r="1.4"/><circle cx="6" cy="2" r="1.4"/><circle cx="2" cy="7" r="1.4"/><circle cx="6" cy="7" r="1.4"/><circle cx="2" cy="12" r="1.4"/><circle cx="6" cy="12" r="1.4"/></svg>'
      handle.style.display = 'none'
      document.body.appendChild(handle)

      let hovered: HoveredBlock | null = null
      let dragging = false
      let hideTimer: ReturnType<typeof setTimeout> | null = null

      const hide = (): void => {
        if (dragging) return
        hovered = null
        handle.style.display = 'none'
      }

      // The handle sits beside the editor, so moving onto it leaves the editor
      // element; a short delay lets that transition complete before hiding.
      const scheduleHide = (): void => {
        if (hideTimer) clearTimeout(hideTimer)
        hideTimer = setTimeout(hide, 160)
      }

      const cancelHide = (): void => {
        if (hideTimer) clearTimeout(hideTimer)
        hideTimer = null
      }

      const showFor = (block: HoveredBlock, top: number, left: number): void => {
        hovered = block
        handle.style.top = `${top}px`
        handle.style.left = `${left}px`
        handle.style.display = 'grid'
      }

      const blockAt = (event: MouseEvent): { block: HoveredBlock; top: number; left: number } | null => {
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
        if (!coords) return null
        const $pos = view.state.doc.resolve(coords.pos)
        if ($pos.depth < 1) return null
        const from = $pos.before(1)
        const to = $pos.after(1)
        const startCoords = view.coordsAtPos(from + 1)
        return {
          block: { from, to },
          top: startCoords.top - 2,
          left: startCoords.left - 28,
        }
      }

      const onMouseMove = (event: MouseEvent): void => {
        if (dragging || !view.editable) return
        if (event.target === handle) return
        const hit = blockAt(event)
        if (!hit) {
          hide()
          return
        }
        showFor(hit.block, hit.top, hit.left)
      }

      const removeDragListeners = (): void => {
        window.removeEventListener('pointermove', followPointer)
        window.removeEventListener('pointerup', finishDrag)
        window.removeEventListener('pointercancel', cancelDrag)
        window.removeEventListener('blur', cancelDrag)
      }

      const cancelDrag = (): void => {
        if (!dragging) return
        dragging = false
        cancelHide()
        removeDragListeners()
        hovered = null
        handle.style.cursor = 'grab'
        handle.style.display = 'none'
      }

      const finishDrag = (event: PointerEvent): void => {
        if (!dragging) return
        const source = hovered
        dragging = false
        cancelHide()
        removeDragListeners()
        handle.style.cursor = 'grab'
        hovered = null
        handle.style.display = 'none'
        if (!source) return

        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
        if (!coords) return
        const $target = view.state.doc.resolve(coords.pos)
        if ($target.depth < 1) return
        const targetStart = $target.before(1)
        const targetEnd = $target.after(1)
        // The cursor's half of the target block decides before vs after.
        const targetCoords = view.coordsAtPos(targetStart + 1)
        const widget = view.nodeDOM(targetStart)
        const height = widget instanceof HTMLElement ? widget.getBoundingClientRect().height : 20
        const insertAt = event.clientY > targetCoords.top + height / 2 ? targetEnd : targetStart
        if (insertAt === source.from || insertAt === source.to) return
        const transaction = moveBlock(view.state, source.from, source.to, insertAt)
        if (transaction) view.dispatch(transaction)
      }

      const followPointer = (event: PointerEvent): void => {
        handle.style.top = `${event.clientY - 8}px`
      }

      const onPointerDown = (event: PointerEvent): void => {
        // Only the primary/left pointer starts a reorder; right-click and
        // secondary touch contacts must not leave the handle in a drag state.
        if (!hovered || !event.isPrimary || event.button !== 0) return
        event.preventDefault()
        dragging = true
        handle.style.cursor = 'grabbing'
        window.addEventListener('pointermove', followPointer)
        window.addEventListener('pointerup', finishDrag)
        window.addEventListener('pointercancel', cancelDrag)
        window.addEventListener('blur', cancelDrag)
      }

      view.dom.addEventListener('mousemove', onMouseMove)
      view.dom.addEventListener('mouseleave', scheduleHide)
      handle.addEventListener('pointerdown', onPointerDown)
      handle.addEventListener('mouseenter', cancelHide)
      handle.addEventListener('mouseleave', scheduleHide)

      return {
        update: () => {
          if (!view.editable) hide()
        },
        destroy: () => {
          view.dom.removeEventListener('mousemove', onMouseMove)
          view.dom.removeEventListener('mouseleave', scheduleHide)
          handle.removeEventListener('pointerdown', onPointerDown)
          handle.removeEventListener('mouseenter', cancelHide)
          handle.removeEventListener('mouseleave', scheduleHide)
          removeDragListeners()
          if (hideTimer) clearTimeout(hideTimer)
          handle.remove()
        },
      }
    },
  })
}