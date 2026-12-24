import { FormEvent, useEffect, useState } from 'react'
import type { DragEvent } from 'react'
import * as signalR from '@microsoft/signalr'
import { API, api, token } from './api'
import type { Board, Card, ChatMessage, TaskList } from './types'

type Session = { id: string; username: string }

function Auth({ onLogin }: { onLogin: (session: Session) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [register, setRegister] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    try {
      if (register) await api('/api/users/register', { method: 'POST', body: JSON.stringify({ username, password }) })
      const result = await api<{ token: string; user: Session }>('/api/users/login', {
        method: 'POST',
        body: JSON.stringify({ username, password })
      })
      localStorage.setItem('mytask.token', result.token)
      localStorage.setItem('mytask.user', JSON.stringify(result.user))
      onLogin(result.user)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Authentication failed')
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand-mark">M</div>
        <h1>MyTask</h1>
        <p>{register ? 'Create an account to get started' : 'Log in to access your boards'}</p>
        <form onSubmit={submit}>
          <label>Username<input value={username} onChange={e => setUsername(e.target.value)} required /></label>
          <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
          {error && <div className="error">{error}</div>}
          <button className="primary" type="submit">{register ? 'Sign up' : 'Log in'}</button>
        </form>
        <button className="link" onClick={() => setRegister(!register)}>
          {register ? 'Already have an account? Log in' : "Don't have an account? Sign up"}
        </button>
      </section>
    </main>
  )
}

function Chat() {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')

  useEffect(() => {
    const connection = new signalR.HubConnectionBuilder()
      .withUrl(`${API}/hubs/chat`, { accessTokenFactory: () => token() })
      .withAutomaticReconnect()
      .build()
    connection.on('ReceiveMessage', (message: ChatMessage) => setMessages(v => [...v, message]))
    connection.start().catch(() => undefined)
    return () => { void connection.stop() }
  }, [])

  async function send() {
    if (!draft.trim()) return
    const connection = new signalR.HubConnectionBuilder()
      .withUrl(`${API}/hubs/chat`, { accessTokenFactory: () => token() })
      .build()
    await connection.start()
    await connection.invoke('SendMessage', draft)
    await connection.stop()
    setDraft('')
  }

  return (
    <div className={`chat ${open ? 'open' : ''}`}>
      {open && <section className="chat-panel">
        <header><strong>Team chat</strong><button onClick={() => setOpen(false)}>×</button></header>
        <div className="messages">{messages.map((m, i) => <div key={i}><b>{m.username}</b><span>{m.message}</span></div>)}</div>
        <div className="chat-compose"><input value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} /><button onClick={send}>Send</button></div>
      </section>}
      <button className="chat-button" onClick={() => setOpen(!open)}>Chat</button>
    </div>
  )
}

function EditorModal({
  editor,
  onClose,
  onSave,
  onDelete
}: {
  editor: { kind: 'board' | 'list' | 'card'; item?: Board | TaskList | Card; listId?: string }
  onClose: () => void
  onSave: (values: { name: string; description: string; dueDate?: string; priority?: number }) => Promise<void>
  onDelete?: () => Promise<void>
}) {
  const item = editor.item
  const [name, setName] = useState(item ? ('name' in item ? item.name : item.title) : '')
  const [description, setDescription] = useState(item?.description || '')
  const [dueDate, setDueDate] = useState(editor.kind === 'card' && item && 'dueDate' in item && item.dueDate ? item.dueDate.slice(0, 16) : '')
  const [priority, setPriority] = useState(editor.kind === 'card' && item && 'priority' in item ? item.priority : 1)

  async function save() {
    if (!name.trim()) return
    await onSave({ name: name.trim(), description, dueDate: dueDate || undefined, priority })
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="editor-modal" role="dialog" aria-modal="true" onMouseDown={e => e.stopPropagation()}>
        <header><h2>{item ? 'Edit' : 'Add'} {editor.kind}</h2><button onClick={onClose}>×</button></header>
        <label>{editor.kind === 'card' ? 'Title' : 'Name'}<input value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Description<textarea rows={5} value={description} onChange={e => setDescription(e.target.value)} /></label>
        {editor.kind === 'card' && <>
          <label>Due date<input type="datetime-local" value={dueDate} onChange={e => setDueDate(e.target.value)} /></label>
          <label>Priority<select value={priority} onChange={e => setPriority(Number(e.target.value))}><option value={1}>1 - High</option><option value={2}>2 - Medium</option><option value={3}>3 - Low</option></select></label>
        </>}
        <footer>
          {onDelete && <button className="danger" onClick={() => void onDelete()}>Delete</button>}
          <span />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={() => void save()} disabled={!name.trim()}>{item ? 'Save' : 'Add'}</button>
        </footer>
      </section>
    </div>
  )
}

function Workspace({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const [boards, setBoards] = useState<Board[]>([])
  const [selected, setSelected] = useState<Board>()
  const [lists, setLists] = useState<TaskList[]>([])
  const [cards, setCards] = useState<Record<string, Card[]>>({})
  const [draggedCard, setDraggedCard] = useState<Card>()
  const [dragOverListId, setDragOverListId] = useState<string>()
  const [draggedListId, setDraggedListId] = useState<string>()
  const [editor, setEditor] = useState<{ kind: 'board' | 'list' | 'card'; item?: Board | TaskList | Card; listId?: string }>()
  const [sortBy, setSortBy] = useState<'date' | 'priority'>('date')

  async function loadBoards() {
    const data = await api<Board[]>('/api/boards')
    setBoards(data)
    if (!selected && data.length) setSelected(data[0])
  }

  async function loadBoard(board: Board) {
    setSelected(board)
    const data = await api<TaskList[]>(`/api/lists/board/${board.id}`)
    setLists(data)
    const next: Record<string, Card[]> = {}
    await Promise.all(data.map(async list => { next[list.id] = await api<Card[]>(`/api/cards/list/${list.id}`) }))
    setCards(next)
  }

  useEffect(() => { void loadBoards() }, [])
  useEffect(() => { if (selected) void loadBoard(selected) }, [selected?.id])

  async function saveEditor(values: { name: string; description: string; dueDate?: string; priority?: number }) {
    if (!editor) return
    if (editor.kind === 'board') {
      const item = editor.item as Board | undefined
      const board = item
        ? await api<Board>(`/api/boards/${item.id}`, { method: 'PUT', body: JSON.stringify({ name: values.name, description: values.description }) })
        : await api<Board>('/api/boards', { method: 'POST', body: JSON.stringify({ name: values.name, description: values.description }) })
      setBoards(v => item ? v.map(b => b.id === board.id ? board : b) : [board, ...v])
      setSelected(board)
    } else if (editor.kind === 'list') {
      const item = editor.item as TaskList | undefined
      const list = item
        ? await api<TaskList>(`/api/lists/${item.id}`, { method: 'PUT', body: JSON.stringify({ name: values.name, description: values.description, order: item.order }) })
        : await api<TaskList>('/api/lists', { method: 'POST', body: JSON.stringify({ name: values.name, description: values.description, boardId: selected?.id, order: lists.length }) })
      setLists(v => item ? v.map(l => l.id === list.id ? list : l) : [...v, list])
      if (!item) setCards(v => ({ ...v, [list.id]: [] }))
    } else {
      const item = editor.item as Card | undefined
      const listId = item?.listId || editor.listId || ''
      const body = { title: values.name, description: values.description, listId, dueDate: values.dueDate ? new Date(values.dueDate).toISOString() : new Date().toISOString(), priority: values.priority || 1, isCompleted: item?.isCompleted || false }
      const card = item
        ? await api<Card>(`/api/cards/${item.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : await api<Card>('/api/cards', { method: 'POST', body: JSON.stringify(body) })
      setCards(v => ({ ...v, [listId]: item ? (v[listId] || []).map(c => c.id === card.id ? card : c) : [...(v[listId] || []), card] }))
    }
    setEditor(undefined)
  }

  async function deleteEditorItem() {
    if (!editor?.item) return
    if (!window.confirm(`Delete this ${editor.kind}?`)) return
    if (editor.kind === 'board') {
      const board = editor.item as Board
      await api(`/api/boards/${board.id}`, { method: 'DELETE' })
      const remaining = boards.filter(b => b.id !== board.id)
      setBoards(remaining)
      setSelected(remaining[0])
    } else if (editor.kind === 'list') {
      const list = editor.item as TaskList
      await api(`/api/lists/${list.id}`, { method: 'DELETE' })
      setLists(v => v.filter(l => l.id !== list.id))
      setCards(v => { const copy = { ...v }; delete copy[list.id]; return copy })
    } else {
      const card = editor.item as Card
      await api(`/api/cards/${card.id}`, { method: 'DELETE' })
      setCards(v => ({ ...v, [card.listId]: (v[card.listId] || []).filter(c => c.id !== card.id) }))
    }
    setEditor(undefined)
  }

  async function toggleCard(card: Card) {
    const updated = await api<Card>(`/api/cards/${card.id}`, { method: 'PUT', body: JSON.stringify({ ...card, isCompleted: !card.isCompleted }) })
    setCards(v => ({ ...v, [card.listId]: v[card.listId].map(c => c.id === card.id ? updated : c) }))
  }

  function startCardDrag(event: DragEvent<HTMLElement>, card: Card) {
    setDraggedCard(card)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/mytask-card', card.id)
  }

  function startListDrag(event: DragEvent<HTMLElement>, listId: string) {
    event.stopPropagation()
    setDraggedListId(listId)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/mytask-list', listId)
  }

  async function dropOnList(event: DragEvent<HTMLElement>, targetListId: string) {
    event.preventDefault()
    event.stopPropagation()
    setDragOverListId(undefined)

    const listId = event.dataTransfer.getData('text/mytask-list') || draggedListId
    if (listId) {
      if (listId !== targetListId) {
        const reordered = [...lists]
        const fromIndex = reordered.findIndex(list => list.id === listId)
        const toIndex = reordered.findIndex(list => list.id === targetListId)
        if (fromIndex >= 0 && toIndex >= 0) {
          const [moved] = reordered.splice(fromIndex, 1)
          reordered.splice(toIndex, 0, moved)
          setLists(reordered)
          await Promise.all(reordered.map((list, order) =>
            api(`/api/lists/${list.id}`, { method: 'PUT', body: JSON.stringify({ name: list.name, description: list.description || '', order }) })
          ))
        }
      }
      setDraggedListId(undefined)
      return
    }

    const cardId = event.dataTransfer.getData('text/mytask-card')
    const card = draggedCard || Object.values(cards).flat().find(candidate => candidate.id === cardId)
    if (!card || card.listId === targetListId) return

    const sourceListId = card.listId
    const movedCard = { ...card, listId: targetListId }
    setCards(value => ({
      ...value,
      [sourceListId]: (value[sourceListId] || []).filter(candidate => candidate.id !== card.id),
      [targetListId]: [...(value[targetListId] || []), movedCard]
    }))

    try {
      await api<Card>(`/api/cards/${card.id}`, {
        method: 'PUT',
        body: JSON.stringify(movedCard)
      })
    } catch {
      if (selected) await loadBoard(selected)
    } finally {
      setDraggedCard(undefined)
    }
  }

  function sortedCards(listId: string) {
    return [...(cards[listId] || [])].sort((a, b) => sortBy === 'date'
      ? new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()
      : (a.priority || 999) - (b.priority || 999))
  }

  return (
    <div className="workspace">
      <nav><div className="nav-brand">MyTask</div><div className="nav-actions"><span>{session.username}</span><button onClick={onLogout}>Logout</button></div></nav>
      <aside>
        <h2>Boards</h2>
        {boards.map(board => <button key={board.id} className={selected?.id === board.id ? 'active' : ''} onClick={() => setSelected(board)}>{board.name}</button>)}
        <button className="add-board" onClick={() => setEditor({ kind: 'board' })}>+ New board</button>
      </aside>
      <main>
        {selected ? <>
          <header className="board-header"><div><h1>{selected.name}</h1><p>{selected.description || 'Organize tasks by workflow'}</p></div><div>
            <select value={sortBy} onChange={e => setSortBy(e.target.value as 'date' | 'priority')} aria-label="Sort cards"><option value="date">Sort by due date</option><option value="priority">Sort by priority</option></select>
            <button onClick={() => setEditor({ kind: 'board', item: selected })}>Edit board</button>
            <button onClick={() => setEditor({ kind: 'list' })}>Add list</button>
          </div></header>
          <div className="board">
            {lists.map(list => <section
              className={`list ${dragOverListId === list.id ? 'drag-over' : ''}`}
              key={list.id}
              onDragOver={event => {
                event.preventDefault()
                setDragOverListId(list.id)
              }}
              onDragLeave={event => {
                if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOverListId(undefined)
              }}
              onDrop={event => dropOnList(event, list.id)}
            >
              <header>
                <span
                  className="list-drag-handle"
                  draggable
                  title="Drag to reorder list"
                  onDragStart={event => startListDrag(event, list.id)}
                  onDragEnd={() => setDraggedListId(undefined)}
                >⠿</span>
                <h3 onClick={() => setEditor({ kind: 'list', item: list })}>{list.name}</h3>
                <button onClick={() => setEditor({ kind: 'card', listId: list.id })}>+</button>
              </header>
              {list.description && <p className="list-description">{list.description}</p>}
              {sortedCards(list.id).map(card => <article
                draggable
                onDragStart={event => startCardDrag(event, card)}
                onDragEnd={() => setDraggedCard(undefined)}
                className={card.isCompleted ? 'completed' : ''}
                key={card.id}
                onClick={() => setEditor({ kind: 'card', item: card })}
              >
                <button className="check" onClick={e => { e.stopPropagation(); void toggleCard(card) }}>{card.isCompleted ? '✓' : ''}</button>
                <div><strong>{card.title}</strong>{card.description && <p>{card.description}</p>}<small>Priority {card.priority} · {card.dueDate ? new Date(card.dueDate).toLocaleString() : 'No due date'}</small></div>
              </article>)}
            </section>)}
          </div>
        </> : <div className="empty">Create a board to begin.</div>}
      </main>
      {editor && <EditorModal editor={editor} onClose={() => setEditor(undefined)} onSave={saveEditor} onDelete={editor.item ? deleteEditorItem : undefined} />}
      <Chat />
    </div>
  )
}

export default function App() {
  const [session, setSession] = useState<Session | undefined>(() => {
    const saved = localStorage.getItem('mytask.user')
    return token() && saved ? JSON.parse(saved) : undefined
  })

  function logout() {
    localStorage.removeItem('mytask.token')
    localStorage.removeItem('mytask.user')
    setSession(undefined)
  }

  return session ? <Workspace session={session} onLogout={logout} /> : <Auth onLogin={setSession} />
}
