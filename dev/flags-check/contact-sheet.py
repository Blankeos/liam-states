from PIL import Image, ImageDraw, ImageFont
import json, sys
info=json.load(open('info.json'))
FP='/System/Library/Fonts/Supplemental/Arial Bold.ttf'
F=ImageFont.truetype(FP,22); FS=ImageFont.truetype(FP,14); FT=ImageFont.truetype(FP,26)
CW,CH=330,270; FW,FH=300,200; cols=5; rows=10
sheet=Image.new('RGB',(cols*CW+20, rows*CH+90),(246,239,224))
d=ImageDraw.Draw(sheet)
d.text((20,18),'All 50 US state flags in the game (current Wikimedia Commons files, checked 2026-12-19). Uncropped, true aspect ratio.',fill=(29,43,83),font=FS)
for i,r in enumerate(sorted(info,key=lambda r:r['name'])):
    x=10+(i%cols)*CW; y=55+(i//cols)*CH
    box=Image.new('RGB',(FW,FH),(235,224,200))
    im=Image.open('webp/%s.webp'%r['abbr'].lower()).convert('RGBA'); im.thumbnail((FW,FH),Image.LANCZOS)
    box.paste(im,((FW-im.width)//2,(FH-im.height)//2),im)
    sheet.paste(box,(x+15,y))
    d.rectangle([x+14,y-1,x+15+FW,y+FH],outline=(29,43,83),width=2)
    name=r['name'].replace(' (U.S. state)','')
    tw=d.textlength(name,font=F); d.text((x+15+(FW-tw)/2,y+FH+8),name,fill=(29,43,83),font=F)
    sub='%s · Commons file updated %s'%(r['abbr'],(r['ts'] or '')[:10])
    tw=d.textlength(sub,font=FS); d.text((x+15+(FW-tw)/2,y+FH+36),sub,fill=(110,110,110),font=FS)
sheet.save('contact-sheet.png')
w,h=sheet.size; sheet.crop((0,0,w,55+5*CH)).save('cs-top.png'); sheet.crop((0,55+5*CH,w,h)).save('cs-bottom.png')
