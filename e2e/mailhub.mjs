// Local stand-in for a mail provider: an SMTP server that keeps every message it receives,
// plus a tiny HTTP API that returns them in the shape the LatticePost dashboard expects from Gmail.
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import http from 'node:http';

export function startMailhub({ smtpPort = 2525, httpPort = 2526 } = {}) {
  const store = [];
  const smtp = new SMTPServer({
    authOptional: true, disabledCommands: ['STARTTLS'], logger: false,
    onData(stream, session, cb) {
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', async () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const m = await simpleParser(raw);
        store.push({
          id: 'm' + (store.length + 1), raw,
          from: m.from?.value?.[0]?.address?.toLowerCase(), fromText: m.from?.text,
          to: session.envelope.rcptTo.map((r) => r.address.toLowerCase()), toText: m.to?.text,
          subject: m.subject || '', text: m.text || '', html: m.html || '', date: Date.now(),
        });
        cb();
      });
    },
  });
  smtp.listen(smtpPort, '127.0.0.1');
  const b64url = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
  const api = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const user = (u.searchParams.get('user') || '').toLowerCase();
    const msgs = store.filter((m) => m.to.includes(user) || m.from === user).reverse().map((m) => ({
      id: m.id, threadId: m.id, snippet: m.text.slice(0, 100), sender: m.fromText, subject: m.subject, body: m.text,
      labelIds: m.from === user ? ['SENT'] : ['INBOX', 'UNREAD'], internalDate: String(m.date), to: m.toText,
      payload: { headers: [{ name: 'From', value: m.fromText }, { name: 'To', value: m.toText }, { name: 'Subject', value: m.subject }], body: { data: b64url(m.text) }, mimeType: 'text/plain' },
    }));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(u.pathname === '/raw' ? store : { messages: msgs, resultSizeEstimate: msgs.length }));
  });
  api.listen(httpPort, '127.0.0.1');
  return { store, close: () => { smtp.close(); api.close(); } };
}
