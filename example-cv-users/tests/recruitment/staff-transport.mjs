// Playwright routes only the first URL of a redirect chain. Catch the
// management landing in Chrome too, without moving polling, mutations or
// cancelled requests out of the normal Playwright transport.
export async function attachStaffTransport(page, origin, worker, errors) {
  const devtools = await page.context().newCDPSession(page);
  const destination = origin + '/dashboard/management';
  async function dispatch({ requestId, request }) {
    if (request.url !== destination || request.method !== 'GET') {
      errors.push('unexpected redirected document');
      return devtools.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    }
    const headers = new Headers(request.headers);
    headers.delete('accept-encoding');
    const response = await worker.dispatchFetch(destination, {
      method: 'GET', headers, redirect: 'manual',
    });
    const reply = [];
    for (const [name, value] of response.headers) {
      if (!['set-cookie', 'content-length', 'content-encoding', 'transfer-encoding'].includes(name)) {
        reply.push({ name, value });
      }
    }
    for (const value of response.headers.getSetCookie()) {
      reply.push({ name: 'set-cookie', value });
    }
    const body = Buffer.from(await response.arrayBuffer()).toString('base64');
    await devtools.send('Fetch.fulfillRequest', {
      requestId, responseCode: response.status, responseHeaders: reply, body,
    });
  }
  devtools.on('Fetch.requestPaused', event => {
    dispatch(event).catch(error => {
      errors.push('staff document transport ' + error.name);
      console.error('isolated staff document', error.message.split('\n')[0].slice(0,120));
    });
  });
  await devtools.send('Fetch.enable', {
    patterns: [{ urlPattern: destination, resourceType: 'Document', requestStage: 'Request' }],
  });
}
