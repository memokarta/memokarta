import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { IconButton } from '@/components/kit'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import type { Item } from '@/gen/mind/v1/board_pb'
import { boardApi, cache, refreshBoard } from '@/lib/api'
import { QueryPlaceholder, Shimmer } from '@/components/Shimmer'
import { useText } from '@/lib/locale'
import { kindName, kinds, type Kind } from '../board/model'
import { useItemTitle } from './useItemTitle'
import { CardBody, useLiveText } from './Body'
import { hasFencedBlocks } from './fences'
import { ItemSheet, type EditorProps } from './ItemSheet'
import './editor.css'

const DocumentEditor = lazy(() => import('./DocumentEditor'))

export type InspectorProps = {
  id: string
  boardItem?: Item
  boardId: string
  workspaceId: string
  editable: boolean
  initialNotes?: boolean
  close: () => void
  open: (item: Item) => void
}

const textKinds = new Set(['note', 'text', 'record', 'checklist'])
type Section = 'details' | 'backlinks' | 'history'
export type SheetControls = ReturnType<typeof useSheetControls>

function useSheetControls(props: InspectorProps, item?: Item) {
  const { id, boardId, boardItem, close } = props
  const [expanded, expand] = useState(false)
  const [sharing, share] = useState(false)
  const [section, show] = useState<Section>()
  const latest =
    boardItem && (!item || boardItem.version > item.version) ? boardItem : item
  const title = useItemTitle({
    id,
    boardId,
    title: latest?.content?.title ?? '',
  })

  function dismiss() {
    if (item) title.leave(close)
    else close()
  }

  function escape(event: KeyboardEvent) {
    if (sharing) share(false)
    else if (section) show(undefined)
    else if (expanded) expand(false)
    else return

    event.preventDefault()
  }

  return {
    expanded,
    expand,
    sharing,
    share,
    section,
    show,
    title,
    dismiss,
    escape,
  }
}

function TextEditor(props: EditorProps) {
  const live = useLiveText(props)
  const focus = useRef<(() => void) | null>(null)

  return (
    <ItemSheet {...props} live={live} focusBody={() => focus.current?.()}>
      <CardBody
        focusRef={focus}
        focusOnOpen={!props.initialNotes}
        doc={live.doc}
        editable={live.enabled}
        checklist={props.item.kind === 'checklist'}
      />
    </ItemSheet>
  )
}

function Editor(props: EditorProps) {
  const { item } = props

  if (item.kind === 'document') return <DocumentEditor {...props} />

  if (textKinds.has(item.kind)) {
    return <TextEditor {...props} />
  }

  return <ItemSheet {...props} />
}

export function Inspector(props: InspectorProps) {
  const { id, boardId, boardItem } = props
  const t = useText()
  const [generation, setGeneration] = useState(0)
  const query = useQuery({
    queryKey: ['item', id],
    queryFn: () => boardApi.getItem({ id }),
    staleTime: 0,
  })

  function refresh() {
    void query.refetch().then((result) => {
      if (result.isSuccess) setGeneration((value) => value + 1)
    })
    void cache.invalidateQueries({ queryKey: ['collection', id] })
    void refreshBoard(boardId)
  }

  const { data, refetch } = query

  useEffect(() => {
    if (
      boardItem &&
      data?.item &&
      boardItem.version > data.item.version &&
      (boardItem.noteCount || data.item.noteCount)
    ) {
      void refetch()
    }
  }, [boardItem, data?.item, refetch])

  const controls = useSheetControls(props, data?.item)
  const preview = data?.item ?? (query.isPending ? boardItem : undefined)
  const kind = preview?.kind
  const Icon = (kinds[kind as Kind] ?? kinds.record).icon
  const placeholder = (
    <>
      <header className="item-head">
        <div className="item-identity">
          <Icon aria-hidden />
          <SheetTitle>
            {kind ? kindName(kind, t) : t('Details', 'Сведения')}
          </SheetTitle>
        </div>
        <div className="item-actions">
          <IconButton label={t('Close', 'Закрыть')} onClick={controls.dismiss}>
            <X />
          </IconButton>
        </div>
      </header>
      <div className="item-scroll">
        <div className="item-page" aria-busy={query.isPending || !!data}>
          {!data && query.error ? (
            <QueryPlaceholder query={query} />
          ) : (
            <>
              <div className="item-title">
                {preview?.content?.title || <Shimmer className="h-7 w-2/5" />}
              </div>
              {preview?.content?.text && textKinds.has(preview.kind) ? (
                <p className="whitespace-pre-wrap break-words text-base leading-relaxed">
                  {preview.content.text}
                </p>
              ) : (
                <>
                  <Shimmer className="mt-2 h-3 w-4/5" />
                  <Shimmer className="mt-3 h-3 w-1/2" />
                </>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )

  return (
    <Sheet
      open
      onOpenChange={(visible) => {
        if (!visible) controls.dismiss()
      }}
    >
      <SheetContent
        className="item-sheet"
        data-kind={kind}
        data-wide={
          kind === 'document' ||
          kind === 'collection' ||
          hasFencedBlocks(preview?.content?.text)
        }
        data-expanded={controls.expanded}
        aria-describedby={undefined}
        showCloseButton={false}
        onPointerDownOutside={(event) => {
          // A first click on a card link can mount the backdrop under the
          // second press. Only a completed click has a native click count.
          const target = event.detail.originalEvent.target

          if (target instanceof Element && target.matches('[data-slot="sheet-overlay"]')) {
            event.preventDefault()
          }
        }}
        onOverlayClick={(event) => {
          if (event.detail === 1) controls.dismiss()
        }}
        onOpenAutoFocus={(event) => {
          if (
            props.editable &&
            kind &&
            (textKinds.has(kind) || kind === 'document')
          ) {
            event.preventDefault()
          }
        }}
        onEscapeKeyDown={controls.escape}
      >
        <Suspense fallback={placeholder}>
          {data?.item ? (
            <Editor
              key={data.item.epoch}
              {...props}
              item={data.item}
              state={data.state}
              backlinks={data.backlinks}
              refresh={refresh}
              detailsKey={generation}
              controls={controls}
            />
          ) : (
            placeholder
          )}
        </Suspense>
      </SheetContent>
    </Sheet>
  )
}
