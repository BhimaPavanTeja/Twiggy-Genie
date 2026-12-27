import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  MapPin,
  ChevronDown,
  ReceiptText,
  ArrowUpRight,
  ShoppingBag,
  SlidersHorizontal,
  Plus,
  Minus,
  X,
  Flame,
  Timer,
  Sparkles,
  Mic,
  ArrowUp,
  Leaf,
  Wallet,
  ShieldCheck,
  UserRound,
  Pencil,
  Check,
  Volume2,
  VolumeX,
  RotateCcw,
  ChevronRight,
  LoaderCircle,
  CircleAlert,
  MessageCircle,
  Utensils,
  LogOut,
  KeyRound,
  ClipboardCopy,
} from 'lucide-react'

const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']
const diets = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-veg' }
const empty = {
  profile: {
    name: 'Guest',
    address: 'City centre',
    city: 'Bengaluru',
    diet: 'veg',
    allergens: [],
    budget: 500,
  },
  cart: { items: [], total: 0 },
  messages: [],
  orders: [],
}
const finished = (o) => ['CANCELLED', 'DELIVERED'].includes(o.status)
const auth = () => ({ Authorization: 'Bearer ' + sessionStorage.token })
async function api(url, body, method) {
  const r = await fetch('/api/' + url, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (r.status === 204) return
  const data = await r.json()
  if (!r.ok) throw Error(data.error || 'Please try again later.')
  return data
}
async function readStream(r, onEvent) {
  if (!r.ok) throw Error((await r.json()).error || 'Try again later.')
  let buffer = ''
  for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line.replace(/^data: /, '')))
  }
}
function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 40 40" width="38">
        <rect width="40" height="40" rx="13" fill="#ff6022" />
        <path
          d="M18 5Q20 18 33 20Q20 22 18 35Q16 22 4 20Q16 18 18 5M30 4Q31 10 36 11Q31 12 30 18Q29 12 24 11Q29 10 30 4"
          fill="white"
        />
      </svg>
      Twiggy<span>Genie</span>
    </div>
  )
}
function Intro({ send, city }) {
  const hour = Number(
    new Date().toLocaleString('en-GB', { hour: '2-digit', timeZone: 'Asia/Kolkata' }),
  )
  const meal = hour < 11 ? 'breakfast' : hour < 16 ? 'lunch' : hour < 19 ? 'snack' : 'dinner'
  const suggestions = [
    [Flame, 'Spicy & affordable', 'Something spicy under ₹300'],
    [Timer, 'Quick delivery', 'Find me food in 30 minutes'],
    [Sparkles, 'Surprise me', 'Pick my ' + meal + ' in ' + city],
  ]
  return (
    <section className="intro">
      <img className="genie" src="/genie.svg" alt="Waving Genie in a chef’s hat" />
      <h1>
        Hey, I’m <em>Genie!</em>
      </h1>
      <p>
        Tell me what you’re craving. I’ll find it, check your
        <br className="wide" /> preferences and get it to your door.
      </p>
      <div className="suggestions">
        {suggestions.map(([Icon, title, text]) => (
          <button key={title} onClick={() => send(text)}>
            <span>
              <Icon size={23} />
              <ArrowUpRight size={17} />
            </span>
            <b>{title}</b>
            <small>{text}</small>
          </button>
        ))}
      </div>
    </section>
  )
}
function Dialog({ title, close, children }) {
  const ref = useRef()
  useEffect(() => {
    ref.current.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section>
        <h2>
          {title}
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </h2>
        {children}
      </section>
    </dialog>
  )
}
function App() {
  const [data, set] = useState(empty),
    [ready, readySet] = useState(false),
    [modal, open] = useState(''),
    [error, alert] = useState(''),
    [draft, type] = useState(''),
    [turn, update] = useState(null),
    [busy, lock] = useState(false),
    [voice, speak] = useState(false),
    [listening, listen] = useState(false),
    [copied, copy] = useState(false)
  const feed = useRef(),
    input = useRef()
  const { profile: p, cart, messages, orders } = data
  const pending = messages.at(-1)?.kind
  const active = orders.find((o) => !finished(o))
  const latest = orders[0]
  const disabled = busy || !ready
  function show(name) {
    alert('')
    open(name)
    copy(false)
  }
  async function reload() {
    set(await api('me'))
    readySet(true)
  }
  async function guest() {
    const { token } = await api('eval/token', empty.profile)
    sessionStorage.token = token
    await reload()
  }
  useEffect(() => {
    ;(async () => {
      if (sessionStorage.token) {
        try {
          await reload()
          return
        } catch (e) {
          if (!e.message.includes('Sign in') && !e.message.includes('Bearer')) throw e
        }
      }
      await guest()
    })().catch((e) => alert(e.message))
  }, [])
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const signal = controller.signal
    ;(async () => {
      while (!signal.aborted) {
        try {
          await readStream(
            await fetch('/api/orders/' + active.order_id + '/events', { headers: auth(), signal }),
            (o) => {
              set((d) => ({
                ...d,
                orders: d.orders.map((old) => (old.order_id === o.order_id ? o : old)),
              }))
            },
          )
        } catch {
          if (signal.aborted) return
        }
        await new Promise((r) => setTimeout(r, 1500))
      }
    })()
    return () => controller.abort()
  }, [active?.order_id])
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [messages, turn, latest?.status])
  async function act(fn) {
    if (busy) return
    lock(true)
    alert('')
    try {
      await fn()
    } catch (e) {
      alert(e.message)
    } finally {
      lock(false)
      update(null)
    }
  }
  function send(message) {
    message = message.trim()
    if (!message || disabled) return
    show('')
    type('')
    act(async () => {
      update({ message, trace: [], text: '' })
      await readStream(
        await fetch('/api/chat', {
          method: 'POST',
          headers: { ...auth(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ message }),
        }),
        (e) => {
          if (e.type === 'error') throw Error(e.error)
          if (e.type === 'tool') update((t) => ({ ...t, trace: [...t.trace, e] }))
          if (e.type === 'delta') update((t) => ({ ...t, text: t.text + e.text }))
          if (e.type === 'done' && voice && window.speechSynthesis) {
            speechSynthesis.cancel()
            speechSynthesis.speak(new SpeechSynthesisUtterance(e.text))
          }
        },
      )
      await reload()
    })
  }
  function mic() {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Speech)
      return alert(
        'Voice input needs a browser with speech recognition. You can type your request here.',
      )
    const rec = new Speech()
    rec.lang = 'en-IN'
    rec.onresult = (e) => {
      type(e.results[0][0].transcript)
      input.current.focus()
    }
    rec.onerror = () => alert('Check microphone permissions and speech recognition access.')
    rec.onend = () => listen(false)
    listen(true)
    rec.start()
  }
  function adjust(i, delta) {
    act(async () => {
      await api('cart', { dish_id: i.id, mode: 'set', quantity: i.quantity + delta })
      await reload()
    })
  }
  function form(e) {
    e.preventDefault()
    const fields = new FormData(e.currentTarget)
    const values = Object.fromEntries(fields)
    act(async () => {
      if (modal === 'Preferences') {
        values.budget = Number(values.budget)
        values.allergens = fields.getAll('allergens')
        await api('profile', values, 'PUT')
      } else {
        const { token } = await api(modal === 'Sign in' ? 'login' : 'signup', values)
        sessionStorage.token = token
      }
      await reload()
      show('')
    })
  }
  const totalQty = cart.items.reduce((n, i) => n + i.quantity, 0)
  const warning = error && (
    <div className="error" role="alert">
      <CircleAlert size={16} />
      {error}
      <button aria-label="Dismiss" onClick={() => alert('')}>
        <X size={16} />
      </button>
    </div>
  )
  const basket = (
    <>
      <h2>
        <ShoppingBag />
        Your cart <span className="count">{totalQty}</span>
      </h2>
      {!totalQty ? (
        <section className="empty">
          <img src="/bag.svg" alt="" />
          <h3>Your cart is empty</h3>
          <p>
            Chat with Genie to add
            <br /> something delicious.
          </p>
        </section>
      ) : (
        <div className="lines">
          <strong>{cart.items[0].restaurant_name}</strong>
          {cart.items.map((i) => (
            <article key={i.id}>
              <div>
                {i.name}
                <small>₹{i.price} each</small>
              </div>
              <div className="step">
                <button disabled={disabled} aria-label="Decrease" onClick={() => adjust(i, -1)}>
                  <Minus size={14} />
                </button>
                {i.quantity}
                <button disabled={disabled} aria-label="Increase" onClick={() => adjust(i, 1)}>
                  <Plus size={14} />
                </button>
              </div>
            </article>
          ))}
          <div className="total">
            Total <b>₹{cart.total}</b>
          </div>
          <button className="primary" disabled={disabled} onClick={() => send('Review cart')}>
            Review cart <ChevronRight size={18} />
          </button>
        </div>
      )}
    </>
  )
  return (
    <>
      <header>
        <nav>
          <Brand />
          <button className="location" onClick={() => show('Preferences')}>
            <MapPin size={17} />
            {p.city}
            <ChevronDown size={14} />
          </button>
          <div className="spacer" />
          <button className="orders" aria-label="Orders" onClick={() => show('Orders')}>
            <ReceiptText size={18} />
            <span>Orders</span>
          </button>
          <button className="person" aria-label="Account" onClick={() => show('Account')}>
            <span className="avatar">{!data.email ? <UserRound size={18} /> : p.name[0]}</span>
            <span>{p.name}</span>
            <ChevronDown size={14} />
          </button>
          <button className="mobile" aria-label="Your cart" onClick={() => show('Your cart')}>
            <ShoppingBag size={20} />
            {totalQty || ''}
          </button>
        </nav>
      </header>
      <main>
        <section className="chat">
          <div className="bar">
            <span className="online"></span>
            {!ready
              ? 'Connecting…'
              : data.demoMode
                ? 'Demo · Sessions can reset'
                : 'Genie is online'}
            <div className="spacer" />
            {messages.length > 0 && (
              <button
                title="Start a new chat"
                onClick={() =>
                  act(async () => {
                    await api('chat/reset', {})
                    await reload()
                  })
                }
              >
                <RotateCcw size={17} />
                New chat
              </button>
            )}
            <button
              aria-label="Toggle spoken replies"
              title="Spoken replies"
              onClick={() => {
                if (voice) window.speechSynthesis?.cancel()
                speak(!voice)
              }}
            >
              {voice ? <Volume2 color="#ed5518" size={19} /> : <VolumeX size={19} />}
            </button>
          </div>
          {!messages.length && !turn ? (
            <Intro send={send} city={p.city} />
          ) : (
            <div className="feed" ref={feed} aria-live="polite">
              {[...messages, ...(turn ? [turn] : [])].map((t, k) => (
                <section key={k}>
                  <div className="mine">{t.message}</div>
                  <div className="reply">
                    <img src="/genie.svg" alt="Genie" />
                    <div>
                      {t.trace.length > 0 && (
                        <details>
                          <summary>
                            <Utensils size={13} /> {t.trace.length} tool call
                            {t.trace.length === 1 ? '' : 's'} <ChevronDown size={13} />
                          </summary>
                          {t.trace.map((c, i) => (
                            <small key={i}>
                              {c.name} · {c.summary}
                            </small>
                          ))}
                        </details>
                      )}
                      {t.text || <LoaderCircle className="spin" />}
                    </div>
                  </div>
                </section>
              ))}
              {latest && (
                <button className="tracker" onClick={() => show('Orders')}>
                  <ReceiptText size={16} />
                  {latest.status.replaceAll('_', ' ')} · ₹{latest.total}
                  <ChevronRight size={14} />
                </button>
              )}
              {!busy &&
                cart.items.length > 0 &&
                ['preview', 'reconfirm'].includes(pending) &&
                data.canConfirm && (
                  <div className="yes">
                    <button onClick={() => send('Yes')}>
                      {pending === 'preview' ? 'Yes, place order' : 'Yes, confirm ₹' + cart.total}
                    </button>
                    <button onClick={() => send('No')}>No thanks</button>
                  </div>
                )}
            </div>
          )}
          {!modal && warning}
          <section className="compose">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                send(draft)
              }}
            >
              <Sparkles className="spark" size={22} />
              <input
                maxLength="500"
                aria-label="Message Genie"
                ref={input}
                placeholder={listening ? 'Listening…' : 'Tell Genie what you’re craving…'}
                value={draft}
                onChange={(e) => type(e.target.value)}
              />
              <button
                className={listening ? 'listening' : ''}
                aria-label="Use microphone"
                type="button"
                disabled={listening}
                onClick={mic}
              >
                <Mic size={21} />
              </button>
              <button className="send" aria-label="Send message" disabled={disabled}>
                {busy ? <LoaderCircle className="spin" /> : <ArrowUp size={23} />}
              </button>
            </form>
            <small>
              <ShieldCheck size={14} />
              Genie always asks before placing an order
            </small>
          </section>
        </section>
        <aside>
          <section className="basket">{basket}</section>
          <section className="prefs">
            <h2>
              <SlidersHorizontal size={20} />
              Preferences
              <button aria-label="Edit preferences" onClick={() => show('Preferences')}>
                <Pencil size={15} />
                Edit
              </button>
            </h2>
            <div>
              <Leaf size={17} />
              Diet<b>{diets[p.diet]}</b>
            </div>
            <div>
              <ShieldCheck size={17} />
              Allergies<b>{p.allergens.join(', ').replaceAll('_', ' ') || 'None'}</b>
            </div>
            <div>
              <Wallet size={17} />
              Budget<b>₹{p.budget}</b>
            </div>
          </section>
        </aside>
      </main>
      {modal && (
        <Dialog key={modal} title={modal} close={() => show('')}>
          {modal === 'Your cart' && <div className="mobileCart">{basket}</div>}
          {modal === 'Orders' && (
            <>
              {!orders.length && <p>No orders yet. Your deliveries will appear here.</p>}
              {orders.map((o) => (
                <article className="order" key={o.order_id}>
                  <b>
                    {o.status.replaceAll('_', ' ')} · ₹{o.total}
                  </b>
                  <p>{o.items.map((i) => i.quantity + ' × ' + i.name).join(', ')}</p>
                  <small>
                    {o.address}, {o.city} · {new Date(o.created_at).toLocaleString()}
                  </small>
                  {['PLACED', 'ACCEPTED'].includes(o.status) && (
                    <button
                      onClick={() =>
                        act(async () => {
                          await api('orders/' + o.order_id + '/cancel', {})
                          await reload()
                        })
                      }
                    >
                      Cancel order
                    </button>
                  )}
                </article>
              ))}
              {orders.some((o) => o.status !== 'CANCELLED') && (
                <button className="primary" onClick={() => send('My usual')}>
                  Reorder my usual
                </button>
              )}
            </>
          )}
          {modal === 'Account' && (
            <div className="account">
              <p>
                {data.demoMode
                  ? 'Temporary demo. Accounts, sessions and orders can expire between requests. Use sample details only.'
                  : data.email || 'Guest session · Sign in to save your orders.'}
              </p>
              <button onClick={() => show('Orders')}>
                <ReceiptText size={17} />
                Orders
              </button>
              <button onClick={() => show('Preferences')}>
                <SlidersHorizontal size={17} />
                Preferences & delivery address
              </button>
              <button
                onClick={() =>
                  act(async () => {
                    await navigator.clipboard.writeText(sessionStorage.token)
                    copy(true)
                  })
                }
              >
                {copied ? <Check size={17} /> : <ClipboardCopy size={17} />}
                {copied ? 'Copied. Keep this token private.' : 'Copy MCP bearer token'}
              </button>
              {!data.email ? (
                <>
                  <button onClick={() => show('Sign in')}>
                    <KeyRound size={17} />
                    Sign in
                  </button>
                  <button className="primary" onClick={() => show('Sign up')}>
                    Create an account
                  </button>
                </>
              ) : (
                <button
                  onClick={() =>
                    act(async () => {
                      await api('logout', {})
                      delete sessionStorage.token
                      await guest()
                      show('')
                    })
                  }
                >
                  <LogOut size={17} />
                  Sign out
                </button>
              )}
            </div>
          )}
          {['Sign up', 'Sign in', 'Preferences'].includes(modal) && (
            <form className="settings" onSubmit={form}>
              {modal === 'Sign up' && (
                <label>
                  Name
                  <input required name="name" maxLength="40" />
                </label>
              )}
              {modal !== 'Preferences' ? (
                <>
                  <label>
                    Email
                    <input name="email" type="email" required />
                  </label>
                  <label>
                    Password
                    <input type="password" required minLength="8" name="password" />
                  </label>
                  {modal === 'Sign in' && (
                    <small>Demo login · demo@twiggy.test / Explore123!</small>
                  )}
                </>
              ) : (
                <>
                  <label>
                    City
                    <select name="city" defaultValue={p.city}>
                      {cities.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Delivery address
                    <input required name="address" defaultValue={p.address} />
                  </label>
                  <label>
                    Diet
                    <select name="diet" defaultValue={p.diet}>
                      {Object.entries(diets).map(([v, t]) => (
                        <option value={v} key={v}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Budget in ₹
                    <input
                      type="number"
                      required
                      min="1"
                      max="1000000"
                      name="budget"
                      defaultValue={p.budget}
                    />
                  </label>
                  <b>Allergies</b>
                  <div className="choices">
                    {[
                      ...new Set([
                        'peanut',
                        'tree_nut',
                        'shellfish',
                        'egg',
                        'dairy',
                        'gluten',
                        'soy',
                        ...p.allergens,
                      ]),
                    ].map((a) => (
                      <label key={a}>
                        <input
                          type="checkbox"
                          name="allergens"
                          defaultChecked={p.allergens.includes(a)}
                          value={a}
                        />
                        {a.replace('_', ' ')}
                      </label>
                    ))}
                  </div>
                  <small>
                    Changing preferences clears incompatible carts. ETA uses the city centre unless
                    coordinates are set via the API.
                  </small>
                </>
              )}
              <button disabled={disabled} className="primary">
                {modal === 'Preferences' ? 'Save preferences' : modal}
              </button>
            </form>
          )}
          {warning}
        </Dialog>
      )}
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
