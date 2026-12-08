const fs=require('fs'); let L=fs.readFileSync('src/components/shell/StudioStage.tsx','utf8').split('\n'); for(let i=236;i<248;i++)console.log((i+1)+': '+L[i]);
