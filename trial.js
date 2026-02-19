const http2 =   require('http2');

const client = http2.connect('https://example.com');

const req = client.request({
  ':method': 'CONNECT',
  ':protocol': 'websocket',
  ':path': '/chat',
  'sec-websocket-version': '13',
  'sec-websocket-key': generateKey(),
});