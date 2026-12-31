import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { MessageCircle, Send, Sparkles, X } from 'lucide-react';
import { buildAssistantContext } from '../lib/analytics';
import {
  getAuthBearerToken,
  getProductCostsMap,
  getStoreSettings,
  listAllActiveBatches,
  listAllProductsLite,
  listDailyOwnerSummaries,
  listDailySalesSummaries,
  listSuppliers,
} from '../lib/db';
import { DEFAULT_SETTINGS } from '../lib/format';
import type { RoleRecord } from '../lib/types';

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  isError?: boolean;
}

interface GlitterParticle {
  id: number;
  dx: number;
  dy: number;
  size: number;
  color: string;
  duration: number;
  delay: number;
}

const GLITTER_COLORS = ['#F6C358', '#FFD97D', '#FFF6D8', '#F4A27A', '#EC8354', '#FFFFFF'];

function createGlitterBurst(burstId: number): GlitterParticle[] {
  const count = 18;
  return Array.from({ length: count }, (_, idx) => {
    const angle = (idx / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
    const distance = 48 + Math.random() * 54;
    return {
      id: burstId * 100 + idx,
      dx: Math.round(Math.cos(angle) * distance),
      dy: Math.round(Math.sin(angle) * distance - 12),
      size: 10 + Math.round(Math.random() * 12),
      color: GLITTER_COLORS[idx % GLITTER_COLORS.length],
      duration: 680 + Math.round(Math.random() * 340),
      delay: Math.round(Math.random() * 80),
    };
  });
}

export function AssistantWidget({ userRole }: { userRole: RoleRecord }) {
  const isOwner = userRole.role === 'owner';
  const [open, setOpen] = useState(false);
  const [glitters, setGlitters] = useState<GlitterParticle[]>([]);
  const burstSeqRef = useRef(0);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text: isOwner
        ? `Hi ${userRole.displayName.split(' ')[0]}! I'm M.Pharm Assistant. Ask me about stock, prices, expiry dates, reorders, or profit.`
        : `Hi ${userRole.displayName.split(' ')[0]}! I'm M.Pharm Assistant. Ask me about stock levels, selling prices, expiry dates, or reorders.`,
    },
  ]);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, open]);

  const triggerGlitters = () => {
    burstSeqRef.current += 1;
    const seq = burstSeqRef.current;
    const particles = createGlitterBurst(seq);
    setGlitters((prev) => [...prev, ...particles]);
    const ids = new Set(particles.map((p) => p.id));
    window.setTimeout(() => {
      setGlitters((prev) => prev.filter((p) => !ids.has(p.id)));
    }, 1150);
  };

  const handleToggleOpen = () => {
    triggerGlitters();
    setOpen((v) => !v);
  };

  const chips = isOwner
    ? [
        'Which items expire within 30 days?',
        'What should I reorder now?',
        'Summary of sales and net profit',
        'Which items are slow movers?',
      ]
    : [
        'Which items expire within 30 days?',
        'What items are low on stock?',
        'What should we reorder soon?',
      ];

  const sendQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || sending) return;

    setInput('');
    setMessages((prev) => [...prev, { role: 'user', text: question }]);
    setSending(true);

    try {
      const token = await getAuthBearerToken();
      if (!token) throw new Error('Please sign in again to use M.Pharm Assistant.');

      // Gather strictly role-scoped store records and calculate figures in code BEFORE calling Gemini.
      const [products, batches, suppliers, staffSummaries] = await Promise.all([
        listAllProductsLite(1000),
        listAllActiveBatches(1500),
        listSuppliers(),
        listDailySalesSummaries(),
      ]);

      const costsMap = isOwner ? await getProductCostsMap() : new Map();
      const ownerSummaries = isOwner ? await listDailyOwnerSummaries() : [];
      const settings = isOwner ? await getStoreSettings() : { ...DEFAULT_SETTINGS, updatedAt: '' };

      const context = buildAssistantContext({
        question,
        role: userRole.role,
        products,
        costsMap,
        batches,
        suppliers,
        ownerSummaries,
        staffSummaries,
        settings,
      });

      const response = await fetch('/api/assistant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          question,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
          context,
        }),
      });

      const data = (await response.json()) as { answer?: string; error?: string };
      if (!response.ok) {
        throw new Error(data.error || 'Unable to get an answer right now.');
      }

      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: data.answer || 'No response received.' },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          isError: true,
          text: err instanceof Error ? err.message : 'Unable to reach M.Pharm Assistant.',
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-40 no-print flex flex-col items-end gap-3">
      {open && (
        <div className="assistant-panel-pop soft-card w-[calc(100vw-2.5rem)] sm:w-[390px] h-[520px] max-h-[75vh] flex flex-col overflow-hidden border border-[#EFE0D6]">
          <div className="bg-[#FFF4EC] px-5 py-4 border-b border-[#EFE0D6] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[#F4A27A] flex items-center justify-center text-[#1A1614] font-extrabold text-sm shrink-0">
                M
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-[#1A1614] truncate">M.Pharm Assistant</h2>
                <p className="text-[11px] text-[#63534B]">
                  {isOwner ? 'Owner view · Figures computed live' : 'Staff view · Stock, price & expiry'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close assistant"
              className="p-1.5 rounded-lg text-[#63534B] hover:bg-[#FFE5D4]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto peach-scroll p-4 space-y-3 bg-white">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-[#F4A27A] text-[#1A1614] font-medium'
                      : m.isError
                        ? 'bg-[#FEECEC] text-[#B91C1C]'
                        : 'bg-[#FFF6F0] text-[#1A1614]'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            ))}
            {sending && (
              <div className="flex justify-start">
                <div className="bg-[#FFF6F0] text-[#63534B] rounded-2xl px-4 py-2.5 text-xs">
                  Checking store records…
                </div>
              </div>
            )}
          </div>

          {/* Quick-question chips */}
          <div className="px-4 py-2 bg-[#FFFBF8] border-t border-[#F4E8DF] flex gap-1.5 overflow-x-auto peach-scroll shrink-0">
            {chips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={sending}
                onClick={() => void sendQuestion(chip)}
                className="px-3 py-1.5 rounded-xl bg-white border border-[#EAD4C5] hover:bg-[#FFF4EC] text-[11px] font-semibold text-[#5C4D46] whitespace-nowrap shrink-0 transition-colors"
              >
                {chip}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuestion(input);
            }}
            className="p-3 bg-white border-t border-[#EFE0D6] flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about stock, expiry, price…"
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#FFFBF8] border border-[#E5D2C5] text-sm text-[#1A1614] placeholder:text-[#9A8478] focus:outline-none focus:border-[#D98256]"
              disabled={sending}
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send question"
              className="p-2.5 rounded-xl bg-[#F4A27A] hover:bg-[#EB8E61] disabled:opacity-50 text-[#1A1614] transition-colors shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
          <p className="px-4 pb-2.5 bg-white text-[10px] text-[#8A766C] text-center">
            For diagnosis or dosing, ask the pharmacist. Emergencies: call 112.
          </p>
        </div>
      )}

      <div className="relative inline-flex items-center justify-center">
        {/* Glitter burst layer */}
        <div className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden="true">
          {glitters.map((g) => {
            const style = {
              '--dx': `${g.dx}px`,
              '--dy': `${g.dy}px`,
              '--dur': `${g.duration}ms`,
              animationDelay: `${g.delay}ms`,
              left: '50%',
              top: '50%',
            } as CSSProperties;
            return (
              <svg
                key={g.id}
                viewBox="0 0 24 24"
                width={g.size}
                height={g.size}
                style={style}
                className="assistant-glitter absolute"
              >
                <path
                  d="M12 1L14.6 9.4L23 12L14.6 14.6L12 23L9.4 14.6L1 12L9.4 9.4L12 1Z"
                  fill={g.color}
                />
              </svg>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleToggleOpen}
          aria-label={open ? 'Close M.Pharm Assistant' : 'Open M.Pharm Assistant'}
          className={`relative z-10 inline-flex items-center gap-2.5 px-5 py-3.5 rounded-2xl bg-[#F4A27A] hover:bg-[#EB8E61] text-[#1A1614] text-sm font-bold transition-transform hover:-translate-y-0.5 active:scale-95 ${
            open ? 'shadow-[0_8px_24px_-4px_rgba(196,102,58,0.45)]' : 'assistant-float'
          }`}
        >
          {open ? (
            <X className="w-5 h-5" />
          ) : (
            <span className="relative inline-flex">
              <MessageCircle className="w-5 h-5" />
              <Sparkles className="w-3 h-3 text-[#FFF7DA] absolute -top-1.5 -right-1.5" />
            </span>
          )}
          <span className="whitespace-nowrap">{open ? 'Close' : 'M.Pharm Assistant'}</span>
        </button>
      </div>
    </div>
  );
}
