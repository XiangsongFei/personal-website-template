// Playwright routes only the first URL of a redirect chain. Chrome's Fetch
// domain observes every hop, including the real 303 after staff sign-in.
// Every request ends here, with no external network or credential fallback.
export async function attachStaffTransport(page, origin, worker, errors, observe) {
  const devtools = await page.context().newCDPSession(page);
  const cancelled = new Set();
  await devtools.send('Network.enable');
  devtools.on('Network.loadingFailed', event => {
    if (event.canceled) cancelled.add(event.requestId);
  });
  async function dispatch({requestId, request, networkId}) {
    const url = new URL(request.url);
    if (url.origin !== origin) {
      errors.push('denied-origin');
      return devtools.send('Fetch.failRequest', {requestId, errorReason:'BlockedByClient'});
    }
    const headers = new Headers(request.headers);
    headers.delete('accept-encoding');
    const response = await worker.dispatchFetch(request.url, {
      method: request.method, headers, redirect: 'manual',
      ...(request.postData ? {body:request.postData} : {}),
    });
    const reply = [];
    for (const [name,value] of response.headers) {
      if (!['set-cookie','content-length','content-encoding','transfer-encoding'].includes(name)) {
        reply.push({name,value});
      }
    }
    for (const value of response.headers.getSetCookie()) reply.push({name:'set-cookie',value});
    if (observe && url.pathname === '/api/recruitment' && request.method === 'POST') {
      await observe(JSON.parse(request.postData).op,response.status);
    }
    const body = Buffer.from(await response.arrayBuffer()).toString('base64');
    // A navigation or AbortController may retire a poll during the RPC.
    if (cancelled.has(networkId)) {
      console.log('Chrome confirmed cancellation before delivery',url.pathname);
      return;
    }
    await devtools.send('Fetch.fulfillRequest', {
      requestId,responseCode:response.status,responseHeaders:reply,body,
    });
  }
  devtools.on('Fetch.requestPaused', event=>{
    dispatch(event).catch(error=>{
      const path = new URL(event.request.url).pathname;
      const reason = error.message.split('\n')[0].slice(0,120);
      console.error('isolated dispatch', path, reason);
      if (!page.isClosed()) errors.push('staff transport '+error.name+' '+path);
    });
  });
  await devtools.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
}
