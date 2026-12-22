import { lazy, Suspense, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Panel } from '@/components/kit'
import type { Item } from '@/gen/mind/v1/board_pb'
import { boardApi, cache, refreshBoard } from '@/lib/api'
import { QueryPlaceholder, RowShimmers } from '@/components/Shimmer'
import { useText } from '@/lib/locale'
import { PlainText, useLiveText } from './Body'
import { ItemSheet, type EditorProps } from './ItemSheet'
import './editor.css'

const DocumentEditor = lazy(() => import('./DocumentEditor'))

export type InspectorProps = {
  id: string
  boardItem?: Item
  boardId: string
  workspaceId: string
  editable: boolean
  close: () => void
  open: (item: Item) => void
}

function TextEditor(props: EditorProps) {
  const live = useLiveText(props)
  const input = useRef<HTMLTextAreaElement>(null)

  return (
    <ItemSheet {...props} live={live} focusBody={() => input.current?.focus()}>
      <PlainText
        inputRef={input}
        doc={live.doc}
        editable={live.enabled}
        checklist={props.item.kind === 'checklist'}
      />
    </ItemSheet>
  )
}

export function Inspector(props: InspectorProps) {
  const { id, boardId, close } = props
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

  const placeholder = (
    <Panel title={t('Details', 'Сведения')} close={close}>
      {query.data ? <RowShimmers /> : <QueryPlaceholder query={query} />}
    </Panel>
  )

  if (!query.data?.item) return placeholder

  const { item, state, backlinks } = query.data
  const editor = {
    ...props,
    item,
    state,
    backlinks,
    refresh,
    detailsKey: generation,
  }

  if (item.kind === 'document') {
    return (
      <Suspense fallback={placeholder}>
        <DocumentEditor key={item.epoch} {...editor} />
      </Suspense>
    )
  }

  if (['note', 'text', 'record', 'checklist'].includes(item.kind)) {
    return <TextEditor key={item.epoch} {...editor} />
  }

  return <ItemSheet key={item.epoch} {...editor} />
}
