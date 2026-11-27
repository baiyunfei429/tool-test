import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

type Filter = 'all' | 'active' | 'completed'

interface Todo {
  id: string
  text: string
  completed: boolean
  createdAt: number
  leaving?: boolean
}

const STORAGE_KEY = 'react-todo-app:todos'

function loadTodos(): Todo[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((t): t is Todo => t && typeof t.id === 'string' && typeof t.text === 'string')
      .map((t) => ({ ...t, completed: !!t.completed, createdAt: t.createdAt ?? Date.now() }))
  } catch {
    return []
  }
}

export default function App() {
  const [todos, setTodos] = useState<Todo[]>(loadTodos)
  const [input, setInput] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  const [mounted, setMounted] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const editRef = useRef<HTMLInputElement>(null)

  // 入场动画
  useEffect(() => {
    const t = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(t)
  }, [])

  // 持久化
  useEffect(() => {
    const serializable = todos.map((t) => ({
      id: t.id,
      text: t.text,
      completed: t.completed,
      createdAt: t.createdAt,
    }))
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable))
  }, [todos])

  // 编辑时自动聚焦
  useEffect(() => {
    if (editingId) editRef.current?.focus()
  }, [editingId])

  const addTodo = () => {
    const text = input.trim()
    if (!text) return
    setTodos((prev) => [
      { id: crypto.randomUUID(), text, completed: false, createdAt: Date.now() },
      ...prev,
    ])
    setInput('')
    inputRef.current?.focus()
  }

  const removeTodo = (id: string) => {
    setTodos((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)))
    window.setTimeout(() => {
      setTodos((prev) => prev.filter((t) => t.id !== id))
    }, 300)
  }

  const toggleTodo = (id: string) => {
    setTodos((prev) => prev.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t)))
  }

  const startEdit = (todo: Todo) => {
    setEditingId(todo.id)
    setEditingText(todo.text)
  }

  const commitEdit = () => {
    if (!editingId) return
    const text = editingText.trim()
    if (text) {
      setTodos((prev) => prev.map((t) => (t.id === editingId ? { ...t, text } : t)))
    }
    setEditingId(null)
    setEditingText('')
  }

  const clearCompleted = () => {
    setTodos((prev) => prev.filter((t) => !t.completed))
  }

  const visible = useMemo(() => {
    if (filter === 'active') return todos.filter((t) => !t.completed)
    if (filter === 'completed') return todos.filter((t) => t.completed)
    return todos
  }, [todos, filter])

  const total = todos.length
  const done = todos.filter((t) => t.completed).length
  const active = total - done
  const percent = total ? Math.round((done / total) * 100) : 0

  return (
    <div className={`app ${mounted ? 'app--mounted' : ''}`}>
      <div className="blob blob--1" />
      <div className="blob blob--2" />

      <main className="card">
        <header className="card__header">
          <h1 className="title">
            <span className="title__icon">✨</span> 我的待办清单
          </h1>
          <p className="subtitle">保持专注，逐个击破</p>
        </header>

        {/* 统计 */}
        <section className="stats">
          <div className="stat">
            <span className="stat__num">{total}</span>
            <span className="stat__label">全部</span>
          </div>
          <div className="stat">
            <span className="stat__num stat__num--active">{active}</span>
            <span className="stat__label">进行中</span>
          </div>
          <div className="stat">
            <span className="stat__num stat__num--done">{done}</span>
            <span className="stat__label">已完成</span>
          </div>
          <div className="stat stat--wide">
            <div className="progress">
              <div className="progress__bar" style={{ width: `${percent}%` }} />
            </div>
            <span className="stat__label">完成度 {percent}%</span>
          </div>
        </section>

        {/* 输入 */}
        <div className="input-row">
          <input
            ref={inputRef}
            className="input"
            value={input}
            placeholder="添加一个新任务，回车即可…"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addTodo()
            }}
          />
          <button className="btn btn--primary" onClick={addTodo} disabled={!input.trim()}>
            添加
          </button>
        </div>

        {/* 筛选 */}
        <div className="toolbar">
          <div className="filters">
            {(
              [
                ['all', '全部'],
                ['active', '进行中'],
                ['completed', '已完成'],
              ] as [Filter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                className={`chip ${filter === key ? 'chip--active' : ''}`}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <button className="btn btn--ghost" onClick={clearCompleted} disabled={done === 0}>
            清除已完成
          </button>
        </div>

        {/* 列表 */}
        <ul className="list">
          {visible.length === 0 && (
            <li className="empty">
              <span className="empty__emoji">🌱</span>
              {filter === 'completed' ? '还没有已完成的任务' : filter === 'active' ? '没有进行中的任务，太棒了！' : '暂无任务，添加一个吧'}
            </li>
          )}
          {visible.map((todo) => (
            <li
              key={todo.id}
              className={`item ${todo.completed ? 'item--done' : ''} ${todo.leaving ? 'item--leaving' : ''}`}
            >
              <button
                className={`checkbox ${todo.completed ? 'checkbox--on' : ''}`}
                onClick={() => toggleTodo(todo.id)}
                aria-label="切换完成状态"
              >
                {todo.completed && (
                  <svg viewBox="0 0 24 24" width="14" height="14">
                    <path
                      d="M20 6L9 17l-5-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </button>

              {editingId === todo.id ? (
                <input
                  ref={editRef}
                  className="edit-input"
                  value={editingText}
                  onChange={(e) => setEditingText(e.target.value)}
                  onBlur={commitEdit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitEdit()
                    if (e.key === 'Escape') {
                      setEditingId(null)
                      setEditingText('')
                    }
                  }}
                />
              ) : (
                <span className="text" onDoubleClick={() => startEdit(todo)}>
                  {todo.text}
                </span>
              )}

              <div className="actions">
                {editingId !== todo.id && (
                  <button className="icon-btn" title="编辑" onClick={() => startEdit(todo)}>
                    ✏️
                  </button>
                )}
                <button className="icon-btn icon-btn--danger" title="删除" onClick={() => removeTodo(todo.id)}>
                  🗑️
                </button>
              </div>
            </li>
          ))}
        </ul>

        <footer className="footer">
          双击任务可编辑 · 数据自动保存在本地
        </footer>
      </main>
    </div>
  )
}
