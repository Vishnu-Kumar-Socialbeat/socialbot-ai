'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

interface Faq {
  id: string;
  question: string;
  answer: string;
}
interface Detail {
  faqs: Faq[];
}

export function FaqPanel({ botId, editable }: { botId: string; editable: boolean }) {
  const [faqs, setFaqs] = useState<Faq[] | null>(null);
  const [form, setForm] = useState<{ id?: string; question: string; answer: string }>({
    question: '',
    answer: '',
  });
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchFaqs = useCallback(async () => {
    const sources = await api<{ id: string; kind: string }[]>(`/knowledge/sources?botId=${botId}`);
    const faq = sources.find((s) => s.kind === 'faq');
    return faq ? (await api<Detail>(`/knowledge/sources/${faq.id}`)).faqs : [];
  }, [botId]);
  const load = useCallback(async () => setFaqs(await fetchFaqs()), [fetchFaqs]);
  useEffect(() => {
    let live = true;
    fetchFaqs()
      .then((f) => live && setFaqs(f))
      .catch(
        (e: unknown) =>
          live && setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not load FAQs.' }),
      );
    return () => {
      live = false;
    };
  }, [fetchFaqs]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const body = { botId, question: form.question, answer: form.answer };
      if (form.id) await api(`/knowledge/faqs/${form.id}`, { method: 'PATCH', body });
      else await api('/knowledge/faqs', { body });
      setMsg({
        tone: 'success',
        text: form.id ? 'FAQ updated.' : 'FAQ added. The assistant can use it within seconds.',
      });
      setForm({ question: '', answer: '' });
      await load();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not save the FAQ.' });
    } finally {
      setBusy(false);
    }
  }

  async function remove(f: Faq) {
    if (!window.confirm('Delete this FAQ?')) return;
    setBusy(true);
    try {
      await api(`/knowledge/faqs/${f.id}`, { method: 'DELETE' });
      await load();
      setMsg({ tone: 'success', text: 'FAQ deleted.' });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not delete.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 pt-6">
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {editable && (
        <form onSubmit={save} className="card space-y-4 p-6" aria-labelledby="faq-form">
          <h2 id="faq-form" className="font-semibold text-ink">
            {form.id ? 'Edit FAQ' : 'Add an FAQ'}
          </h2>
          <div>
            <label htmlFor="q" className="label">
              Question
            </label>
            <input
              id="q"
              className="input"
              required
              minLength={3}
              maxLength={500}
              value={form.question}
              onChange={(e) => setForm({ ...form, question: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="a" className="label">
              Answer
            </label>
            <textarea
              id="a"
              className="input min-h-28"
              required
              maxLength={5000}
              value={form.answer}
              onChange={(e) => setForm({ ...form, answer: e.target.value })}
            />
          </div>
          <div className="flex gap-3">
            <button
              className="btn-primary"
              disabled={busy || form.question.trim().length < 3 || !form.answer.trim()}
            >
              {busy ? 'Saving…' : form.id ? 'Save changes' : 'Add FAQ'}
            </button>
            {form.id && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setForm({ question: '', answer: '' })}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
      <section className="card p-6" aria-labelledby="faq-list" aria-busy={faqs === null}>
        <h2 id="faq-list" className="font-semibold text-ink">
          FAQs {faqs && <span className="text-ink-3">({faqs.length})</span>}
        </h2>
        {faqs === null ? (
          <p className="mt-3 text-sm text-ink-3">Loading…</p>
        ) : faqs.length === 0 ? (
          <p className="mt-3 text-sm text-ink-3">
            No FAQs yet. Add the questions your team answers most often.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {faqs.map((f) => (
              <li key={f.id} className="py-3">
                <p className="font-medium text-ink">{f.question}</p>
                <p className="mt-1 text-sm whitespace-pre-line text-ink-2">{f.answer}</p>
                {editable && (
                  <div className="mt-2 flex gap-1">
                    <button
                      type="button"
                      className="btn-ghost min-h-8 px-2 text-sm"
                      onClick={() => setForm(f)}
                    >
                      Edit<span className="sr-only"> {f.question}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-ghost min-h-8 px-2 text-sm text-danger"
                      disabled={busy}
                      onClick={() => void remove(f)}
                    >
                      Delete<span className="sr-only"> {f.question}</span>
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
