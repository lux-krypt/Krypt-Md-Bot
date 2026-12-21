window.LK_API_BASE = 'https://hermes-wb-1.tail8f83ad.ts.net';
function API(path){const b=(window.LK_API_BASE||'').replace(/\/+$/,'');return b+'/'+path.replace(/^\/+/, '');}
