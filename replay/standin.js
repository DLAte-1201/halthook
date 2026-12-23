'use strict';
// A stand-in for the model on 127.0.0.1. The real Claude Code connects to it and gets a fixed list of tool calls,
// so the shells, the permission rules and the hooks are the real ones. No account, no tokens.
const http = require('http');
const MARK = 'replay-case';
module.exports = { MARK, serve(steps) {
  const results = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.method !== 'POST') return json({ data: [], has_more: false });
      if (req.url.includes('count_tokens')) return json({ input_tokens: 1 });
      if (!req.url.split('?')[0].endsWith('/messages')) return json({});
      let q = {}; try { q = JSON.parse(raw); } catch (e) { /* not ours */ }
      const msgs = q.messages || [];
      let content = [{ type: 'text', text: 'ok' }];
      if (q.tools && JSON.stringify(msgs[0] || '').includes(MARK)) {
        const turn = msgs.filter((m) => m.role === 'assistant').length;
        const last = msgs[msgs.length - 1].content;
        if (turn) results[turn - 1] = (Array.isArray(last) ? last : []).filter((c) => c.type === 'tool_result')
          .map((c) => (typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join(' '))).join(' ');
        if (turn < steps.length) content = [{ type: 'tool_use', id: 'toolu_replay' + turn, name: steps[turn][0], input: steps[turn][1] }];
      }
      const stop = content[0].type === 'tool_use' ? 'tool_use' : 'end_turn';
      const msg = { id: 'msg_replay' + Date.now(), type: 'message', role: 'assistant', model: 'stand-in', usage: { input_tokens: 1, output_tokens: 1 } };
      if (!q.stream) return json({ ...msg, content, stop_reason: stop, stop_sequence: null });
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (type, o) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`);
      send('message_start', { message: { ...msg, content: [], stop_reason: null, stop_sequence: null } });
      content.forEach((c, index) => {
        const tool = c.type === 'tool_use';
        send('content_block_start', { index, content_block: tool ? { ...c, input: {} } : { ...c, text: '' } });
        send('content_block_delta', { index, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } : { type: 'text_delta', text: c.text } });
        send('content_block_stop', { index });
      });
      send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
      send('message_stop', {});
      res.end();
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port, results, close: () => { srv.closeAllConnections(); srv.close(); } })));
} };
