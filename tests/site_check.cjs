// Shared by the browser tests: stop with a clear message when the site under test is not being served.
exports.requireSite = async url => {
  let problem;
  try {
    const response = await fetch(url, {signal: AbortSignal.timeout(5000)});
    if (response.ok) return;
    problem = `HTTP ${response.status}`;
  } catch (error) { problem = error.cause?.code ?? error.message; }
  throw Error(`Site not reachable at ${url} (${problem}). Serve the export with ` +
    '`python tools/serve_github_pages_preview.py --directory .scratch --port 8770` and set STATIC_SITE_URL.');
};
