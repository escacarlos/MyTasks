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

function Workspace({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const [boards, setBoards] = useState<Board[]>([])
  const [selected, setSelected] = useState<Board>()
  const [lists, setLists] = useState<TaskList[]>([])
  const [cards, setCards] = useState<Record<string, Card[]>>({})
  const [boardName, setBoardName] = useState('')
  const [draggedCard, setDraggedCard] = useState<Card>()
  const [dragOverListId, setDragOverListId] = useState<string>()
  const [draggedListId, setDraggedListId] = useState<string>()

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

  async function createBoard() {
    if (!boardName.trim()) return
    const board = await api<Board>('/api/boards', { method: 'POST', body: JSON.stringify({ name: boardName, description: '' }) })
    setBoards(v => [board, ...v])
    setSelected(board)
    setBoardName('')
  }

  async function createList() {
    if (!selected) return
    const name = window.prompt('List name')
    if (!name) return
    const list = await api<TaskList>('/api/lists', { method: 'POST', body: JSON.stringify({ name, boardId: selected.id, order: lists.length }) })
    setLists(v => [...v, list])
    setCards(v => ({ ...v, [list.id]: [] }))
  }

  async function createCard(listId: string) {
    const title = window.prompt('Card title')
    if (!title) return
    const card = await api<Card>('/api/cards', { method: 'POST', body: JSON.stringify({ title, description: '', listId, dueDate: new Date().toISOString(), priority: 1, isCompleted: false }) })
    setCards(v => ({ ...v, [listId]: [...(v[listId] || []), card] }))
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
            api(`/api/lists/${list.id}`, { method: 'PUT', body: JSON.stringify({ name: list.name, order }) })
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

  async function deleteBoard() {
    if (!selected || !window.confirm(`Delete ${selected.name}?`)) return
    await api(`/api/boards/${selected.id}`, { method: 'DELETE' })
    const remaining = boards.filter(b => b.id !== selected.id)
    setBoards(remaining)
    setSelected(remaining[0])
  }

  return (
    <div className="workspace">
      <nav><div className="nav-brand">MyTask</div><div className="nav-actions"><span>{session.username}</span><button onClick={onLogout}>Logout</button></div></nav>
      <aside>
        <h2>Boards</h2>
        {boards.map(board => <button key={board.id} className={selected?.id === board.id ? 'active' : ''} onClick={() => setSelected(board)}>{board.name}</button>)}
        <div className="new-board"><input placeholder="New board" value={boardName} onChange={e => setBoardName(e.target.value)} /><button onClick={createBoard}>+</button></div>
      </aside>
      <main>
        {selected ? <>
          <header className="board-header"><div><h1>{selected.name}</h1><p>{selected.description || 'Organize tasks by workflow'}</p></div><div><button onClick={createList}>Add list</button><button className="danger" onClick={deleteBoard}>Delete board</button></div></header>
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
                <h3>{list.name}</h3>
                <button onClick={() => createCard(list.id)}>+</button>
              </header>
              {(cards[list.id] || []).map(card => <article
                draggable
                onDragStart={event => startCardDrag(event, card)}
                onDragEnd={() => setDraggedCard(undefined)}
                className={card.isCompleted ? 'completed' : ''}
                key={card.id}
              >
                <button className="check" onClick={() => toggleCard(card)}>{card.isCompleted ? '✓' : ''}</button>
                <div><strong>{card.title}</strong>{card.description && <p>{card.description}</p>}<small>Priority {card.priority}</small></div>
              </article>)}
            </section>)}
          </div>
        </> : <div className="empty">Create a board to begin.</div>}
      </main>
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
