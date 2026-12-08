const fs=require('fs'); let L=fs.readFileSync('src/components/shell/workspaces/SettingsWorkspace.tsx','utf8').split('\n'); for(let i=72;i<82;i++)console.log((i+1)+': '+L[i]);
