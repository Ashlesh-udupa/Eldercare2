/**
 * Fix: after wrapping routes with asyncHandler(async (req, res) => { ... },
 * the closing '});' needs to become '}));' to close the asyncHandler call.
 *
 * This script finds all router.METHOD lines followed by asyncHandler and
 * fixes the mismatched closing parentheses.
 */
const fs = require('fs');
const path = require('path');

const routesDir = path.join(__dirname, '..', 'routes');
const files = fs.readdirSync(routesDir).map(f => path.join(routesDir, f));

files.forEach(fp => {
  let code = fs.readFileSync(fp, 'utf8');
  if (!code.includes('asyncHandler')) return;

  // Split into lines and process
  const lines = code.split('\n');
  const result = [];
  
  // Track open asyncHandler calls
  let openHandlers = 0;
  let braceDepth = 0;
  let inHandler = false;
  let handlerBraceStart = 0;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    
    // Detect asyncHandler opening
    if (/asyncHandler\(async \(req, res\)/.test(line)) {
      openHandlers++;
      inHandler = true;
      handlerBraceStart = (line.match(/{/g) || []).length - (line.match(/}/g) || []).length;
      braceDepth = handlerBraceStart;
      result.push(line);
      continue;
    }
    
    if (inHandler) {
      const opens = (line.match(/{/g) || []).length;
      const closes = (line.match(/}/g) || []).length;
      braceDepth += opens - closes;
      
      // When we return to depth 0 and line ends the route with });
      if (braceDepth <= 0 && /^\s*\}\);?\s*$/.test(line)) {
        // This closes the async function — needs extra ) for asyncHandler
        result.push(line.replace(/\}\);?\s*$/, '}));'));
        inHandler = false;
        braceDepth = 0;
        continue;
      }
    }
    
    result.push(line);
  }
  
  const fixed = result.join('\n');
  fs.writeFileSync(fp, fixed, 'utf8');
  console.log('Fixed closing parens:', path.basename(fp));
});
