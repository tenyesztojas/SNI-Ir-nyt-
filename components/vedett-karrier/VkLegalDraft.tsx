/**
 * F5 – Védett Karrier jogi TERVEZET megjelenítése (egyszerű, biztonságos markdown: címsorok, bekezdések, listák,
 * táblázatsorok szövegként). Nincs HTML-befecskendezés: minden szöveg React-szövegcsomópont.
 */
export default function VkLegalDraft({ markdown }: { markdown: string }) {
  const blocks: JSX.Element[] = []
  let list: string[] = []
  const flush = () => {
    if (list.length) blocks.push(<ul key={`l${blocks.length}`} className="mb-3 list-disc pl-6 text-sm text-gray-700 space-y-1">{list.map((t, i) => <li key={i}>{t}</li>)}</ul>)
    list = []
  }
  markdown.split('\n').forEach((raw, i) => {
    const line = raw.trimEnd()
    if (/^\s*[-*] /.test(line)) { list.push(line.replace(/^\s*[-*] /, '')); return }
    flush()
    if (!line.trim()) return
    if (line.startsWith('# ')) blocks.push(<h2 key={i} className="text-2xl font-bold text-sni-text">{line.slice(2)}</h2>)
    else if (line.startsWith('## ')) blocks.push(<h3 key={i} className="mt-6 mb-2 text-lg font-bold text-sni-text">{line.slice(3)}</h3>)
    else if (/^\|[-| ]+\|$/.test(line)) return
    else if (line.startsWith('|')) blocks.push(<p key={i} className="mb-1 text-sm text-gray-700">{line.split('|').map(c => c.trim()).filter(Boolean).join(' – ')}</p>)
    else blocks.push(<p key={i} className="mb-3 text-sm leading-relaxed text-gray-700">{line}</p>)
  })
  flush()
  return (
    <div className="mt-12 mb-6 border-t-2 border-sni-brand-teal pt-8" data-testid="vk-legal-draft">
      <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        Tervezet – nem hatályos. A Védett Karrier szakasz hatálybalépése az éles jóváhagyáskor történik.
      </p>
      {blocks}
    </div>
  )
}
