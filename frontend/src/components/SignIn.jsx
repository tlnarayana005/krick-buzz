import React, { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { api } from '../state/store.js'

export default function SignIn({ close, signedIn }) {
  const dialog = useRef(null)
  const [signup, setSignup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current.showModal() }, [])
  async function submit(e) {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true)
    setError('')
    try {
      const session = await api('auth/' + (signup ? 'signup' : 'login'), data)
      signedIn(session)
      close()
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  return <dialog ref={dialog} onCancel={close} aria-labelledby="auth-title">
    <button className="close" aria-label="Close" onClick={close}><X/></button>
    <img src="/ball.svg" width="42" alt=""/>
    <h2 id="auth-title">{signup ? 'Create your account' : 'Sign in to Krikbuzz'}</h2>
    <form onSubmit={submit}>
      {signup && <label>Name<input name="name" autoComplete="name" maxLength={80} required/></label>}
      <label>Email<input type="email" name="email" autoComplete="email" required/></label>
      <label>Password<input type="password" name="password" minLength={8} maxLength={128} required
        autoComplete={signup ? 'new-password' : 'current-password'} placeholder="At least 8 characters"/></label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}</button>
    </form>
    <button className="more" onClick={() => { setSignup(!signup); setError('') }}>
      {signup ? 'Already a fan? Sign in' : 'New here? Create an account'}</button>
  </dialog>
}
