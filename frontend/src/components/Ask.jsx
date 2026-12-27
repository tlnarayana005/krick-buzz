import React, { useEffect, useRef, useState } from 'react'
import { Mic, Send, Sparkles, Volume2, VolumeX } from 'lucide-react'
import { api } from '../state/store.js'

const labels = {
  gemini: 'Gemini selected the wording from verified match facts.',
  scorecard: 'Scorecard only · Gemini was not needed.',
  'missing-key': 'Scorecard only · Server has no Gemini key.',
  busy: 'Scorecard only · Gemini requests are busy.',
  quota: 'Scorecard only · Gemini rate limit reached.',
  budget: 'Scorecard only · Daily AI limit reached.',
  invalid: 'Scorecard only · Gemini response failed validation.',
  configuration: 'Scorecard only · Check Gemini key, model and access.',
  unavailable: 'Scorecard only · Gemini request failed.'
}

export default function Ask({ live }) {
  const [source, setSource] = useState('')
  const [question, type] = useState('')
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [speak, toggle] = useState(false)
  const [listening, listen] = useState(false)
  const recognition = useRef(null)
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
  useEffect(() => () => { recognition.current?.abort(); window.speechSynthesis?.cancel() }, [])
  async function ask(value) {
    if (!live || busy || !value.trim()) return
    type(value)
    setBusy(true)
    setAnswer('')
    setSource('')
    window.speechSynthesis?.cancel()
    try {
      const result = await api('matches/demo/ask', { question: value })
      setAnswer(result.answer)
      setSource(result.source)
      if (speak) window.speechSynthesis.speak(new SpeechSynthesisUtterance(result.answer))
    } catch (err) { setAnswer(err.message) }
    finally { setBusy(false) }
  }
  function record() {
    setSource('')
    if (listening) return recognition.current.stop()
    try {
      const mic = new Speech()
      recognition.current = mic
      mic.lang = 'en-IN'
      mic.onresult = e => ask(e.results[0][0].transcript)
      mic.onend = () => listen(false)
      mic.onerror = () => setAnswer('Could not hear you. Try typing your question.')
      mic.start()
      listen(true)
    } catch { listen(false); setAnswer('Microphone unavailable. Please type instead.') }
  }
  return <section id="ask" className="panel side ask">
    <div className="flex justify-between items-center">
      <h2><Sparkles className="violet" size={22}/>Ask the match</h2>
      {window.speechSynthesis && <button className="icon" aria-label="Speak answers" title="Speak answers"
        aria-pressed={speak} onClick={() => { window.speechSynthesis.cancel(); toggle(!speak) }}>
        {speak ? <Volume2 size={18}/> : <VolumeX size={18}/>}</button>}
    </div>
    <form className="entry" onSubmit={e => { e.preventDefault(); ask(question) }}>
      <input value={question} maxLength={300} onChange={e => type(e.target.value)} aria-label="Ask about the match"
        disabled={!live || busy || listening} placeholder={listening ? 'Listening…' : 'Ask a question…'}/>
      {Speech && <button type="button" className="icon" aria-label={listening ? 'Stop listening' : 'Ask by voice'}
        aria-pressed={listening} disabled={!live || busy} onClick={record}><Mic size={18}/></button>}
      <button disabled={!live || busy || !question.trim() || listening} aria-label="Submit question"><Send size={16}/></button>
    </form>
    <div className="suggestions">{['Top scorer', 'Last 5 overs', 'Run rate'].map(q =>
      <button key={q} disabled={!live || busy || listening} onClick={() => ask(q)}>{q}</button>)}</div>
    <div role="status">{(busy || answer) && <p className="answer">{busy ? 'Checking the scorecard…' : answer}</p>}
      {labels[source] && <small>{labels[source]}</small>}
    </div>
  </section>
}
