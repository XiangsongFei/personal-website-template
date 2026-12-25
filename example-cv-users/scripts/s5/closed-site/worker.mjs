// Dedicated hostname placeholder. No origin fetch, assets, secrets or bindings.
export default {
  fetch() {
    return new Response(null, {status:404,headers:{
      'Cache-Control':'no-store',
      'X-Robots-Tag':'noindex, nofollow, noarchive',
      'Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"
    }});
  }
};
