; altplayer.s of GoatTracker 2.76 without comments and blank lines. Its own header says:
; "NOTE: This playroutine source code does not fall under the GPL license!
; Use it, or song binaries created from it freely for any purpose, commercial or noncommercial."
.IF (ZPGHOSTREGS == 0)
mt_temp1 = zpbase+0
mt_temp2 = zpbase+1
.ELSE
ghostfreqlo = zpbase+0
ghostfreqhi = zpbase+1
ghostpulselo = zpbase+2
ghostpulsehi = zpbase+3
ghostwave = zpbase+4
ghostad = zpbase+5
ghostsr = zpbase+6
ghostfiltcutlow = zpbase+21
ghostfiltcutoff = zpbase+22
ghostfiltctrl = zpbase+23
ghostfilttype = zpbase+24
mt_temp1 = zpbase+25
mt_temp2 = zpbase+26
.ENDIF
ENDPATT = $00
INS = $00
FX = $40
FXONLY = $50
NOTE = $60
REST = $bd
KEYOFF = $be
KEYON = $bf
FIRSTPACKEDREST = $c0
PACKEDREST = $00
DONOTHING = $00
PORTAUP = $01
PORTADOWN = $02
TONEPORTA = $03
VIBRATO = $04
SETAD = $05
SETSR = $06
SETWAVE = $07
SETWAVEPTR = $08
SETPULSEPTR = $09
SETFILTPTR = $0a
SETFILTCTRL = $0b
SETFILTCUTOFF = $0c
SETMASTERVOL = $0d
SETFUNKTEMPO = $0e
SETTEMPO = $0f
REPEAT = $d0
TRANSDOWN = $e0
TRANS = $f0
TRANSUP = $f0
LOOPSONG = $ff
LOOPWAVE = $ff
LOOPPULSE = $ff
LOOPFILT = $ff
SETPULSE = $80
SETFILTER = $80
SETCUTOFF = $00
.ORG (base)
jmp mt_init
jmp mt_play
.IF (SOUNDSUPPORT != 0)
jmp mt_playsfx
.ENDIF
.IF (VOLSUPPORT != 0)
jmp mt_setmastervol
.ENDIF
.IF (NOAUTHORINFO == 0)
authorinfopos = base + $20
checkpos1:
.IF ((authorinfopos - checkpos1) > 15)
mt_tick0jumptbl:
.BYTE (mt_tick0_0 % 256)
.BYTE (mt_tick0_12 % 256)
.BYTE (mt_tick0_12 % 256)
.BYTE (mt_tick0_34 % 256)
.BYTE (mt_tick0_34 % 256)
.BYTE (mt_tick0_5 % 256)
.BYTE (mt_tick0_6 % 256)
.BYTE (mt_tick0_7 % 256)
.BYTE (mt_tick0_8 % 256)
.BYTE (mt_tick0_9 % 256)
.BYTE (mt_tick0_a % 256)
.BYTE (mt_tick0_b % 256)
.BYTE (mt_tick0_c % 256)
.BYTE (mt_tick0_d % 256)
.BYTE (mt_tick0_e % 256)
.BYTE (mt_tick0_f % 256)
.ENDIF
checkpos2:
.IF ((authorinfopos - checkpos2) > 4)
mt_effectjumptbl:
.BYTE (mt_effect_0 % 256)
.BYTE (mt_effect_12 % 256)
.BYTE (mt_effect_12 % 256)
.BYTE (mt_effect_3 % 256)
.BYTE (mt_effect_4 % 256)
.ENDIF
checkpos3:
.IF ((authorinfopos - checkpos3) > 1)
mt_funktempotbl:
.BYTE (8,5)
.ENDIF
checkpos4:
.IF ((authorinfopos - checkpos4) > 0) .BYTE (0) .ENDIF
checkpos5:
.IF ((authorinfopos - checkpos5) > 0) .BYTE (0) .ENDIF
checkpos6:
.IF ((authorinfopos - checkpos6) > 0) .BYTE (0) .ENDIF
mt_author:
.BYTE (0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0)
.BYTE (0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0)
.ENDIF
mt_tick0_0:
.IF (NOEFFECTS == 0)
.IF (NOINSTRVIB == 0)
lda mt_insvibparam-1,y
jmp mt_tick0_34
.ELSE
.IF (NOVIB == 0)
lda #$00
jmp mt_tick0_34
.ENDIF
.ENDIF
.ENDIF
mt_tick0_12:
.IF (NOVIB == 0)
tay
lda #$00
sta mt_chnvibtime,x
tya
.ENDIF
mt_tick0_34:
.IF (NOEFFECTS == 0)
.IF ((NOTONEPORTA == 0) || (NOPORTAMENTO == 0) || (NOVIB == 0))
sta mt_chnparam,x
lda mt_chnnewfx,x
sta mt_chnfx,x
.ENDIF
rts
.ENDIF
mt_tick0_5:
.IF (NOSETAD == 0)
.IF (BUFFEREDWRITES == 0)
sta SIDBASE+$05,x
.ELSE
.IF (GHOSTREGS == 0)
sta mt_chnad,x
.ELSE
sta <ghostad,x
.ENDIF
.ENDIF
rts
.ENDIF
mt_tick0_6:
.IF (NOSETSR == 0)
.IF (BUFFEREDWRITES == 0)
sta SIDBASE+$06,x
.ELSE
.IF (GHOSTREGS == 0)
sta mt_chnsr,x
.ELSE
sta <ghostsr,x
.ENDIF
.ENDIF
rts
.ENDIF
mt_tick0_7:
.IF (NOSETWAVE == 0)
sta mt_chnwave,x
rts
.ENDIF
mt_tick0_8:
.IF (NOSETWAVEPTR == 0)
sta mt_chnwaveptr,x
.IF (NOWAVEDELAY == 0)
lda #$00
sta mt_chnwavetime,x
.ENDIF
rts
.ENDIF
mt_tick0_9:
.IF (NOSETPULSEPTR == 0)
sta mt_chnpulseptr,x
lda #$00
sta mt_chnpulsetime,x
rts
.ENDIF
mt_tick0_a:
.IF (NOSETFILTPTR == 0)
.IF (NOFILTERMOD == 0)
ldy #$00
sty mt_filttime+1
.ENDIF
mt_tick0_a_step:
sta mt_filtstep+1
rts
.ENDIF
mt_tick0_b:
.IF (NOSETFILTCTRL == 0)
sta mt_filtctrl+1
.IF (NOSETFILTPTR == 0)
beq mt_tick0_a_step
.ELSE
bne mt_tick0_b_noset
sta mt_filtstep+1
mt_tick0_b_noset:
.ENDIF
rts
.ENDIF
mt_tick0_c:
.IF (NOSETFILTCUTOFF == 0)
sta mt_filtcutoff+1
rts
.ENDIF
mt_tick0_d:
.IF (NOSETMASTERVOL == 0)
.IF (NOAUTHORINFO == 0)
cmp #$10
bcs mt_tick0_d_timing
.ENDIF
mt_setmastervol:
sta mt_masterfader+1
rts
.IF (NOAUTHORINFO == 0)
mt_tick0_d_timing:
sta mt_author+31
rts
.ENDIF
.ENDIF
mt_tick0_e:
.IF (NOFUNKTEMPO == 0)
tay
lda mt_speedlefttbl-1,y
sta mt_funktempotbl
lda mt_speedrighttbl-1,y
sta mt_funktempotbl+1
lda #$00
.IF (NOCHANNELTEMPO == 0)
beq mt_tick0_f_setglobaltempo
.ENDIF
.ENDIF
mt_tick0_f:
.IF ((NOCHANNELTEMPO == 0) && (NOGLOBALTEMPO == 0))
bmi mt_tick0_f_setchantempo
.ENDIF
mt_tick0_f_setglobaltempo:
.IF (NOGLOBALTEMPO == 0)
sta mt_chntempo
.IF (NUMCHANNELS > 1)
sta mt_chntempo+7
.ENDIF
.IF (NUMCHANNELS > 2)
sta mt_chntempo+14
.ENDIF
rts
.ENDIF
mt_tick0_f_setchantempo:
.IF (NOCHANNELTEMPO == 0)
and #$7f
sta mt_chntempo,x
rts
.ENDIF
.IF (NOINSTRVIB == 0)
mt_effect_0_delay:
dec mt_chnvibdelay,x
mt_effect_0_donothing:
jmp mt_done
mt_effect_0: beq mt_effect_0_donothing
lda mt_chnvibdelay,x
bne mt_effect_0_delay
.ELSE
mt_effect_0:
mt_effect_0_donothing:
jmp mt_done
.ENDIF
mt_effect_4:
.IF (NOVIB == 0)
.IF (NOCALCULATEDSPEED == 0)
lda mt_speedlefttbl-1,y
.IF (NONORMALSPEED == 0)
bmi mt_effect_4_nohibyteclear
ldy #$00
sty <mt_temp2
.ENDIF
mt_effect_4_nohibyteclear:
and #$7f
sta mt_effect_4_speedcmp+1
.ELSE
lda #$00
sta <mt_temp2
.ENDIF
lda mt_chnvibtime,x
bmi mt_effect_4_nodir
.IF (NOCALCULATEDSPEED != 0)
cmp mt_speedlefttbl-1,y
.ELSE
mt_effect_4_speedcmp:
cmp #$00
.ENDIF
bcc mt_effect_4_nodir2
beq mt_effect_4_nodir
eor #$ff
mt_effect_4_nodir:
clc
mt_effect_4_nodir2:
adc #$02
mt_vibdone:
sta mt_chnvibtime,x
lsr
bcc mt_freqadd
bcs mt_freqsub
.ENDIF
mt_effect_3:
.IF (NOTONEPORTA == 0)
tya
beq mt_effect_3_found
.ENDIF
mt_effect_12:
.IF ((NOTONEPORTA == 0) || (NOPORTAMENTO == 0))
.IF (NOCALCULATEDSPEED != 0)
lda mt_speedlefttbl-1,y
sta <mt_temp2
.ENDIF
.ENDIF
.IF (NOPORTAMENTO == 0)
.IF (NOWAVECMD != 0)
lda mt_chnfx,x
.ELSE
mt_effectnum:
lda #$00
.ENDIF
cmp #$02
bcc mt_freqadd
beq mt_freqsub
.ELSE
.IF (NOTONEPORTA == 0)
sec
.ENDIF
.ENDIF
.IF (NOTONEPORTA == 0)
ldy mt_chnnote,y
.IF (GHOSTREGS == 0)
lda mt_chnfreqlo,x
sbc mt_freqtbllo-FIRSTNOTE,y
pha
lda mt_chnfreqhi,x
.ELSE
lda <ghostfreqlo,x
sbc mt_freqtbllo-FIRSTNOTE,y
pha
lda <ghostfreqhi,x
.ENDIF
sbc mt_freqtblhi-FIRSTNOTE,y
tay
pla
bcs mt_effect_3_down
mt_effect_3_up:
adc <mt_temp1
tya
adc <mt_temp2
bpl mt_effect_3_found
.ENDIF
.IF ((NOTONEPORTA == 0) || (NOPORTAMENTO == 0) || (NOVIB == 0))
mt_freqadd:
.IF (GHOSTREGS == 0)
lda mt_chnfreqlo,x
adc <mt_temp1
sta mt_chnfreqlo,x
lda mt_chnfreqhi,x
.ELSE
lda <ghostfreqlo,x
adc <mt_temp1
sta <ghostfreqlo,x
lda <ghostfreqhi,x
.ENDIF
adc <mt_temp2
jmp mt_storefreqhi
.ENDIF
.IF (NOTONEPORTA == 0)
mt_effect_3_down:
sbc <mt_temp1
tya
sbc <mt_temp2
bmi mt_effect_3_found
.ENDIF
.IF ((NOTONEPORTA == 0) || (NOPORTAMENTO == 0) || (NOVIB == 0))
mt_freqsub:
.IF (GHOSTREGS == 0)
lda mt_chnfreqlo,x
sbc <mt_temp1
sta mt_chnfreqlo,x
lda mt_chnfreqhi,x
.ELSE
lda <ghostfreqlo,x
sbc <mt_temp1
sta <ghostfreqlo,x
lda <ghostfreqhi,x
.ENDIF
sbc <mt_temp2
jmp mt_storefreqhi
.ENDIF
mt_effect_3_found:
.IF (NOTONEPORTA == 0)
.IF (NOCALCULATEDSPEED == 0)
lda mt_chnnote,x
jmp mt_wavenoteabs
.ELSE
ldy mt_chnnote,y
jmp mt_wavenote
.ENDIF
.ENDIF
mt_init:
.IF (NUMSONGS > 1)
sta mt_init+5
asl
adc #$00
.ENDIF
sta mt_initsongnum+1
rts
.IF (SOUNDSUPPORT != 0)
mt_playsfx: sta mt_playsfxlo+1
sty mt_playsfxhi+1
lda mt_chnsfx,x
beq mt_playsfxok
tya
cmp mt_chnsfxhi,x
bcc mt_playsfxskip
bne mt_playsfxok
lda mt_playsfxlo+1
cmp mt_chnsfxlo,x
bcc mt_playsfxskip
mt_playsfxok: lda #$01
sta mt_chnsfx,x
mt_playsfxlo: lda #$00
sta mt_chnsfxlo,x
mt_playsfxhi: lda #$00
sta mt_chnsfxhi,x
mt_playsfxskip: rts
.ENDIF
.IF ((VOLSUPPORT != 0) && (NOSETMASTERVOL != 0))
mt_setmastervol:
sta mt_masterfader+1
rts
.ENDIF
mt_play:
.IF ((ZPGHOSTREGS == 0) && (GHOSTREGS != 0))
ldx #0
mt_copyregs: lda ghostregs,x
sta SIDBASE,x
inx
cpx #25
bne mt_copyregs
.ENDIF
ldx #$00
mt_initsongnum:
ldy #$00
bmi mt_filtstep
txa
ldx #NUMCHANNELS * 14 - 1
mt_resetloop:
sta mt_chnsongptr,x
dex
bpl mt_resetloop
.IF (GHOSTREGS == 0)
.IF (NUMCHANNELS == 2)
sta SIDBASE+$12
.ENDIF
.IF (NUMCHANNELS == 1)
sta SIDBASE+$0b
sta SIDBASE+$12
.ENDIF
sta SIDBASE+$15
.ELSE
sta <ghostfiltcutlow
.ENDIF
sta mt_filtctrl+1
.IF (NOFILTER == 0)
sta mt_filtstep+1
.ENDIF
stx mt_initsongnum+1
tax
.IF (NUMCHANNELS == 3)
jsr mt_initchn
ldx #$07
jsr mt_initchn
ldx #$0e
.ENDIF
.IF (NUMCHANNELS == 2)
jsr mt_initchn
ldx #$07
.ENDIF
mt_initchn:
.IF (NUMSONGS > 1)
tya
iny
sta mt_chnsongnum,x
.ENDIF
mt_defaulttempo:
lda #DEFAULTTEMPO
sta mt_chntempo,x
lda #$01
sta mt_chncounter,x
sta mt_chninstr,x
jmp mt_loadregswave
mt_filtstep:
.IF (NOFILTER == 0)
ldy #$00
beq mt_filtdone
.IF (NOFILTERMOD == 0)
mt_filttime:
lda #$00
bne mt_filtmod
.ENDIF
mt_newfiltstep:
lda mt_filttimetbl-1,y
beq mt_setcutoff
.IF (NOFILTERMOD == 0)
bpl mt_newfiltmod
.ENDIF
mt_setfilt:
asl
sta mt_filttype+1
lda mt_filtspdtbl-1,y
sta mt_filtctrl+1
lda mt_filttimetbl,y
bne mt_nextfiltstep2
mt_setcutoff2:
iny
mt_setcutoff:
lda mt_filtspdtbl-1,y
sta mt_filtcutoff+1
.IF (NOFILTERMOD == 0)
jmp mt_nextfiltstep
mt_newfiltmod:
sta mt_filttime+1
mt_filtmod:
lda mt_filtspdtbl-1,y
clc
adc mt_filtcutoff+1
sta mt_filtcutoff+1
dec mt_filttime+1
bne mt_storecutoff
.ENDIF
mt_nextfiltstep:
lda mt_filttimetbl,y
mt_nextfiltstep2:
cmp #LOOPFILT
iny
tya
bcc mt_nofiltjump
lda mt_filtspdtbl-1,y
mt_nofiltjump:
sta mt_filtstep+1
mt_filtdone:
mt_filtcutoff:
lda #$00
mt_storecutoff:
.IF (GHOSTREGS == 0)
sta SIDBASE+$16
.ELSE
sta <ghostfiltcutoff
.ENDIF
.ENDIF
mt_filtctrl:
lda #$00
.IF (GHOSTREGS == 0)
sta SIDBASE+$17
.ELSE
sta <ghostfiltctrl
.ENDIF
mt_filttype:
lda #$00
mt_masterfader:
ora #$0f
.IF (GHOSTREGS == 0)
sta SIDBASE+$18
.ELSE
sta <ghostfilttype
.ENDIF
.IF (NUMCHANNELS == 3)
jsr mt_execchn
ldx #$07
jsr mt_execchn
ldx #$0e
.ENDIF
.IF (NUMCHANNELS == 2)
jsr mt_execchn
ldx #$07
.ENDIF
mt_execchn:
dec mt_chncounter,x
beq mt_tick0
mt_notick0:
bpl mt_effects
lda mt_chntempo,x
.IF (NOFUNKTEMPO == 0)
cmp #$02
bcs mt_nofunktempo
tay
eor #$01
sta mt_chntempo,x
lda mt_funktempotbl,y
sbc #$00
.ENDIF
mt_nofunktempo:
sta mt_chncounter,x
mt_effects:
jmp mt_waveexec
mt_repeat:
.IF (NOREPEAT == 0)
sbc #REPEAT
inc mt_chnrepeat,x
cmp mt_chnrepeat,x
bne mt_nonewpatt
mt_repeatdone:
lda #$00
sta mt_chnrepeat,x
beq mt_repeatdone2
.ENDIF
mt_tick0:
.IF (NOEFFECTS == 0)
ldy mt_chnnewfx,y
lda mt_tick0jumptbl,y
sta mt_tick0jump1+1
sta mt_tick0jump2+1
.ENDIF
mt_checknewpatt:
lda mt_chnpattptr,x
bne mt_nonewpatt
mt_sequencer:
ldy mt_chnsongnum,y
lda mt_songtbllo,y
sta <mt_temp1
lda mt_songtblhi,y
sta <mt_temp2
ldy mt_chnsongptr,y
lda (mt_temp1),y
cmp #LOOPSONG
bcc mt_noloop
iny
lda (mt_temp1),y
tay
lda (mt_temp1),y
mt_noloop:
.IF (NOTRANS == 0)
cmp #TRANSDOWN
bcc mt_notrans
sbc #TRANS
sta mt_chntrans,x
iny
lda (mt_temp1),y
.ENDIF
mt_notrans:
.IF (NOREPEAT == 0)
cmp #REPEAT
bcs mt_repeat
.ENDIF
sta mt_chnpattnum,x
mt_repeatdone2:
iny
tya
sta mt_chnsongptr,x
mt_nonewpatt:
ldy mt_chninstr,y
.IF (FIXEDPARAMS == 0)
lda mt_insgatetimer-1,y
sta mt_chngatetimer,x
.ENDIF
lda mt_chnnewnote,x
beq mt_nonewnoteinit
mt_newnoteinit:
sec
sbc #NOTE
sta mt_chnnote,x
lda #$00
.IF (NOEFFECTS == 0)
.IF ((NOTONEPORTA == 0) || (NOPORTAMENTO == 0) || (NOVIB == 0))
sta mt_chnfx,x
.ENDIF
.ENDIF
sta mt_chnnewnote,x
.IF (NOINSTRVIB == 0)
lda mt_insvibdelay-1,y
sta mt_chnvibdelay,x
.IF (NOEFFECTS == 0)
lda mt_insvibparam-1,y
sta mt_chnparam,x
.ENDIF
.ENDIF
.IF (NOTONEPORTA == 0)
lda mt_chnnewfx,x
cmp #TONEPORTA
beq mt_nonewnoteinit
.ENDIF
.IF (FIXEDPARAMS == 0)
lda mt_insfirstwave-1,y
.IF (NOFIRSTWAVECMD == 0)
beq mt_skipwave
cmp #$fe
bcs mt_skipwave2
.ENDIF
.ELSE
lda #FIRSTWAVEPARAM
.ENDIF
sta mt_chnwave,x
.IF ((BUFFEREDWRITES == 0) && (NOFIRSTWAVECMD != 0))
sta SIDBASE+$04,x
.ENDIF
.IF ((NUMLEGATOINSTR > 0) || (NOFIRSTWAVECMD == 0))
lda #$ff
mt_skipwave2:
sta mt_chngate,x
.ELSE
inc mt_chngate,x
.ENDIF
mt_skipwave:
.IF ((BUFFEREDWRITES == 0) && (NOFIRSTWAVECMD == 0))
lda mt_chnwave,x
and mt_chngate,x
sta SIDBASE+$04,x
.ENDIF
lda mt_inswaveptr-1,y
sta mt_chnwaveptr,x
.IF (NOPULSE == 0)
lda mt_inspulseptr-1,y
beq mt_skippulse
sta mt_chnpulseptr,x
.IF (NOPULSEMOD == 0)
lda #$00
sta mt_chnpulsetime,x
.ENDIF
.ENDIF
mt_skippulse:
.IF (NOFILTER == 0)
lda mt_insfiltptr-1,y
beq mt_skipfilt
sta mt_filtstep+1
.IF (NOFILTERMOD == 0)
lda #$00
sta mt_filttime+1
.ENDIF
.ENDIF
mt_skipfilt:
lda mt_insad-1,y
.IF (BUFFEREDWRITES == 0)
sta SIDBASE+$05,x
.ELSE
.IF (GHOSTREGS == 0)
sta mt_chnad,x
.ELSE
sta <ghostad,x
.ENDIF
.ENDIF
lda mt_inssr-1,y
.IF (BUFFEREDWRITES == 0)
sta SIDBASE+$06,x
.ELSE
.IF (GHOSTREGS == 0)
sta mt_chnsr,x
.ELSE
sta <ghostsr,x
.ENDIF
.ENDIF
.IF (NOEFFECTS == 0)
lda mt_chnnewparam,x
mt_tick0jump1:
.IF (BUFFEREDWRITES == 0)
jmp mt_tick0_0
.ELSE
jsr mt_tick0_0
jmp mt_loadregs
.ENDIF
.ELSE
.IF (BUFFEREDWRITES == 0)
rts
.ELSE
jmp mt_loadregs
.ENDIF
.ENDIF
.IF (NOWAVECMD == 0)
mt_wavecmd:
jmp mt_execwavecmd
.ENDIF
mt_nonewnoteinit:
.IF (NOEFFECTS == 0)
lda mt_chnnewparam,x
mt_tick0jump2:
jsr mt_tick0_0
.ENDIF
mt_waveexec:
ldy mt_chnwaveptr,y
beq mt_wavedone
lda mt_wavetbl-1,y
.IF (NOWAVEDELAY == 0)
cmp #$10
bcs mt_nowavedelay
cmp mt_chnwavetime,x
beq mt_nowavechange
inc mt_chnwavetime,x
bne mt_wavedone
mt_nowavedelay:
sbc #$10
.ELSE
beq mt_nowavechange
.ENDIF
.IF (NOWAVECMD == 0)
cmp #$e0
bcs mt_nowavechange
.ENDIF
sta mt_chnwave,x
mt_nowavechange:
lda mt_wavetbl,y
cmp #LOOPWAVE
iny
tya
bcc mt_nowavejump
.IF (NOWAVECMD != 0)
clc
.ENDIF
lda mt_notetbl-1,y
mt_nowavejump:
sta mt_chnwaveptr,x
.IF (NOWAVEDELAY == 0)
lda #$00
sta mt_chnwavetime,x
.ENDIF
.IF (NOWAVECMD == 0)
lda mt_wavetbl-2,y
cmp #$e0
bcs mt_wavecmd
.ENDIF
lda mt_notetbl-2,y
.IF ((NOTONEPORTA == 0) || (NOPORTAMENTO == 0) || (NOVIB == 0))
bne mt_wavefreq
mt_wavedone:
.IF (REALTIMEOPTIMIZATION != 0)
lda mt_chncounter,x
.IF (PULSEOPTIMIZATION != 0)
beq mt_gatetimer
.ELSE
beq mt_done
.ENDIF
.ENDIF
.IF (NOEFFECTS == 0)
ldy mt_chnfx,y
.IF (NOWAVECMD == 0)
.IF (.DEFINED(mt_effectnum))
sty mt_effectnum+1
.ENDIF
.ENDIF
lda mt_effectjumptbl,y
sta mt_effectjump+1
ldy mt_chnparam,y
.ELSE
ldy mt_chninstr,y
lda mt_insvibparam-1,y
tay
.ENDIF
mt_setspeedparam:
.IF (NOCALCULATEDSPEED != 0)
lda mt_speedrighttbl-1,y
sta <mt_temp1
.ELSE
.IF (NONORMALSPEED == 0)
lda mt_speedlefttbl-1,y
bmi mt_calculatedspeed
mt_normalspeed:
sta <mt_temp2
lda mt_speedrighttbl-1,y
sta <mt_temp1
jmp mt_effectjump
.ELSE
.IF (NOZEROSPEED == 0)
bne mt_calculatedspeed
mt_zerospeed:
sty <mt_temp1
sty <mt_temp2
beq mt_effectjump
.ENDIF
.ENDIF
mt_calculatedspeed:
lda mt_speedrighttbl-1,y
sta mt_cscount+1
sty mt_csresty+1
ldy mt_chnlastnote,y
lda mt_freqtbllo+1-FIRSTNOTE,y
sec
sbc mt_freqtbllo-FIRSTNOTE,y
sta <mt_temp1
lda mt_freqtblhi+1-FIRSTNOTE,y
sbc mt_freqtblhi-FIRSTNOTE,y
mt_cscount: ldy #$00
beq mt_csresty
mt_csloop: lsr
ror <mt_temp1
dey
bne mt_csloop
mt_csresty: ldy #$00
sta <mt_temp2
.ENDIF
mt_effectjump:
jmp mt_effect_0
.ELSE
beq mt_wavedone
.ENDIF
mt_wavefreq:
bpl mt_wavenoteabs
adc mt_chnnote,x
and #$7f
mt_wavenoteabs:
.IF (NOCALCULATEDSPEED == 0)
sta mt_chnlastnote,x
.ENDIF
tay
mt_wavenote:
.IF (NOVIB == 0)
lda #$00
sta mt_chnvibtime,x
.ENDIF
lda mt_freqtbllo-FIRSTNOTE,y
.IF (GHOSTREGS == 0)
sta mt_chnfreqlo,x
lda mt_freqtblhi-FIRSTNOTE,y
mt_storefreqhi:
sta mt_chnfreqhi,x
.ELSE
sta <ghostfreqlo,x
lda mt_freqtblhi-FIRSTNOTE,y
mt_storefreqhi:
sta <ghostfreqhi,x
.ENDIF
.IF ((NOTONEPORTA != 0) && (NOPORTAMENTO != 0) && (NOVIB != 0))
mt_wavedone:
.ENDIF
mt_done:
.IF (PULSEOPTIMIZATION != 0)
lda mt_chncounter,x
mt_gatetimer:
.IF (FIXEDPARAMS == 0)
cmp mt_chngatetimer,x
.ELSE
cmp #GATETIMERPARAM
.ENDIF
beq mt_getnewnote
.ENDIF
.IF (NOPULSE == 0)
mt_pulseexec:
ldy mt_chnpulseptr,y
beq mt_pulseskip
.IF (PULSEOPTIMIZATION != 0)
ora mt_chnpattptr,x
beq mt_pulseskip
.ENDIF
.IF (NOPULSEMOD == 0)
lda mt_chnpulsetime,x
bne mt_pulsemod
.ENDIF
mt_newpulsestep:
lda mt_pulsetimetbl-1,y
.IF (NOPULSEMOD == 0)
bpl mt_newpulsemod
.ENDIF
mt_setpulse:
.IF (SIMPLEPULSE == 0)
.IF (GHOSTREGS == 0)
sta mt_chnpulsehi,x
.ELSE
sta <ghostpulsehi,x
.ENDIF
.ENDIF
lda mt_pulsespdtbl-1,y
.IF (GHOSTREGS == 0)
sta mt_chnpulselo,x
.ELSE
sta <ghostpulselo,x
.IF (SIMPLEPULSE != 0)
sta <ghostpulsehi,x
.ENDIF
.ENDIF
.IF (NOPULSEMOD == 0)
jmp mt_nextpulsestep
mt_newpulsemod:
sta mt_chnpulsetime,x
mt_pulsemod:
.IF (SIMPLEPULSE == 0)
lda mt_pulsespdtbl-1,y
clc
bpl mt_pulseup
.IF (GHOSTREGS == 0)
dec mt_chnpulsehi,x
mt_pulseup:
adc mt_chnpulselo,x
sta mt_chnpulselo,x
bcc mt_pulsenotover
inc mt_chnpulsehi,x
.ELSE
dec <ghostpulsehi,x
mt_pulseup:
adc <ghostpulselo,x
sta <ghostpulselo,x
bcc mt_pulsenotover
inc <ghostpulsehi,x
.ENDIF
mt_pulsenotover:
.ELSE
.IF (GHOSTREGS == 0)
lda mt_chnpulselo,x
clc
adc mt_pulsespdtbl-1,y
adc #$00
sta mt_chnpulselo,x
.ELSE
lda <ghostpulselo,x
clc
adc mt_pulsespdtbl-1,y
adc #$00
sta <ghostpulselo,x
sta <ghostpulsehi,x
.ENDIF
.ENDIF
dec mt_chnpulsetime,x
bne mt_pulsedone2
.ENDIF
mt_nextpulsestep:
lda mt_pulsetimetbl,y
cmp #LOOPPULSE
iny
tya
bcc mt_nopulsejump
lda mt_pulsespdtbl-1,y
mt_nopulsejump:
sta mt_chnpulseptr,x
mt_pulsedone:
.IF (BUFFEREDWRITES == 0)
lda mt_chnpulselo,x
.ENDIF
mt_pulsedone2:
.IF (BUFFEREDWRITES == 0)
sta SIDBASE+$02,x
.IF (SIMPLEPULSE == 0)
lda mt_chnpulsehi,x
.ENDIF
sta SIDBASE+$03,x
.ENDIF
mt_pulseskip:
.ENDIF
.IF (PULSEOPTIMIZATION == 0)
lda mt_chncounter,x
mt_gatetimer:
.IF (FIXEDPARAMS == 0)
cmp mt_chngatetimer,x
.ELSE
cmp #GATETIMERPARAM
.ENDIF
beq mt_getnewnote
.ENDIF
jmp mt_loadregs
mt_getnewnote:
ldy mt_chnpattnum,y
lda mt_patttbllo,y
sta <mt_temp1
lda mt_patttblhi,y
sta <mt_temp2
ldy mt_chnpattptr,y
lda (mt_temp1),y
cmp #FX
bcc mt_instr
.IF (NOEFFECTS == 0)
cmp #NOTE
bcc mt_fx
.ENDIF
cmp #FIRSTPACKEDREST
bcc mt_note
mt_packedrest:
lda mt_chnpackedrest,x
bne mt_packedrestnonew
lda (mt_temp1),y
mt_packedrestnonew:
adc #$00
sta mt_chnpackedrest,x
beq mt_rest
bne mt_loadregs
mt_instr:
sta mt_chninstr,x
iny
lda (mt_temp1),y
.IF (NOEFFECTS == 0)
cmp #NOTE
bcs mt_note
mt_fx:
cmp #FXONLY
and #$0f
sta mt_chnnewfx,x
beq mt_fx_noparam
iny
lda (mt_temp1),y
sta mt_chnnewparam,x
mt_fx_noparam:
bcs mt_rest
mt_fx_getnote:
iny
lda (mt_temp1),y
.ENDIF
mt_note:
cmp #REST
.IF (NOGATE == 0)
bcc mt_normalnote
.ENDIF
beq mt_rest
mt_gate:
.IF (NOGATE == 0)
ora #$f0
bne mt_setgate
.ENDIF
mt_normalnote:
.IF (NOTRANS == 0)
adc mt_chntrans,x
.ENDIF
sta mt_chnnewnote,x
.IF (NOTONEPORTA == 0)
lda mt_chnnewfx,x
cmp #TONEPORTA
beq mt_rest
.ENDIF
.IF (((NUMHRINSTR > 0) && (NUMNOHRINSTR > 0)) || (NUMLEGATOINSTR > 0))
lda mt_chninstr,x
cmp #FIRSTNOHRINSTR
.IF (NUMLEGATOINSTR > 0)
bcs mt_nohr_legato
.ELSE
bcs mt_skiphr
.ENDIF
.ENDIF
.IF (NUMHRINSTR > 0)
lda #ADPARAM
.IF (BUFFEREDWRITES == 0)
sta SIDBASE+$05,x
.ELSE
.IF (GHOSTREGS == 0)
sta mt_chnad,x
.ELSE
sta <ghostad,x
.ENDIF
.ENDIF
lda #SRPARAM
.IF (BUFFEREDWRITES == 0)
sta SIDBASE+$06,x
.ELSE
.IF (GHOSTREGS == 0)
sta mt_chnsr,x
.ELSE
sta <ghostsr,x
.ENDIF
.ENDIF
.ENDIF
mt_skiphr:
lda #$fe
mt_setgate:
sta mt_chngate,x
mt_rest:
iny
lda (mt_temp1),y
beq mt_endpatt
tya
mt_endpatt:
sta mt_chnpattptr,x
mt_loadregs:
.IF (BUFFEREDWRITES == 0)
mt_loadregswave:lda mt_chnwave,x
and mt_chngate,x
sta SIDBASE+$04,x
lda mt_chnfreqlo,x
sta SIDBASE+$00,x
lda mt_chnfreqhi,x
sta SIDBASE+$01,x
.ELSE
.IF (SOUNDSUPPORT != 0)
ldy mt_chnsfx,y
bne mt_sfxexec
.ENDIF
.IF (GHOSTREGS == 0)
mt_loadregswave:lda mt_chnwave,x
and mt_chngate,x
sta SIDBASE+$04,x
lda mt_chnfreqlo,x
sta SIDBASE+$00,x
lda mt_chnfreqhi,x
sta SIDBASE+$01,x
lda mt_chnpulselo,x
.IF (SIMPLEPULSE == 0)
sta SIDBASE+$02,x
lda mt_chnpulsehi,x
sta SIDBASE+$03,x
.ELSE
sta SIDBASE+$02,x
sta SIDBASE+$03,x
.ENDIF
.IF (SOUNDSUPPORT != 0)
lda mt_chnsfx,x
bne mt_loadskipadsr
.ENDIF
lda mt_chnad,x
sta SIDBASE+$05,x
lda mt_chnsr,x
sta SIDBASE+$06,x
mt_loadskipadsr:
.ELSE
mt_loadregswave:lda mt_chnwave,x
and mt_chngate,x
sta <ghostwave,x
.ENDIF
.ENDIF
rts
.IF (NUMLEGATOINSTR > 0)
mt_nohr_legato:
cmp #FIRSTLEGATOINSTR
bcc mt_skiphr
bcs mt_rest
.ENDIF
.IF (SOUNDSUPPORT != 0)
.IF (GHOSTREGS == 0)
mt_sfxexec: lda mt_chnsfxlo,x
sta <mt_temp1
lda mt_chnsfxhi,x
sta <mt_temp2
lda #$fe
sta mt_chngate,x
lda #$00
sta mt_chnwaveptr,x
inc mt_chnsfx,x
cpy #$02
beq mt_sfxexec_frame0
bcs mt_sfxexec_framen
sta SIDBASE+$05,x
sta SIDBASE+$06,x
bcc mt_loadregswave
mt_sfxexec_frame0:
tay
lda (mt_temp1),y
sta SIDBASE+$05,x
iny
lda (mt_temp1),y
sta SIDBASE+$06,x
iny
lda (mt_temp1),y
sta SIDBASE+$02,x
sta SIDBASE+$03,x
lda #$09
mt_sfxexec_wavechg:
sta mt_chnwave,x
sta SIDBASE+$04,x
mt_sfxexec_done:
rts
mt_sfxexec_framen:
lda (mt_temp1),y
bne mt_sfxexec_noend
mt_sfxexec_end:
sta mt_chnsfx,x
beq mt_sfxexec_wavechg
mt_sfxexec_noend:
tay
lda mt_freqtbllo-$80,y
sta SIDBASE+$00,x
lda mt_freqtblhi-$80,y
sta SIDBASE+$01,x
ldy mt_chnsfx,y
lda (mt_temp1),y
beq mt_sfxexec_done
cmp #$82
bcs mt_sfxexec_done
inc mt_chnsfx,x
bcc mt_sfxexec_wavechg
.ELSE
mt_sfxexec:
lda mt_chnsfxlo,x
sta <mt_temp1
lda mt_chnsfxhi,x
sta <mt_temp2
lda #$fe
sta mt_chngate,x
lda #$00
sta mt_chnwaveptr,x
inc mt_chnsfx,x
cpy #$02
bcc mt_sfxexec_fr1
beq mt_sfxexec_fr2
mt_sfxexec_fr3:
lda (mt_temp1),y
bne mt_sfxexec_noend
mt_sfxexec_end:
sta mt_chnsfx,x
beq mt_sfxexec_wavechg
mt_sfxexec_noend:
tay
lda mt_freqtbllo-$80,y
sta <ghostfreqlo,x
lda mt_freqtblhi-$80,y
sta <ghostfreqhi,x
ldy mt_chnsfx,y
lda (mt_temp1),y
beq mt_sfxexec_done
cmp #$82
bcs mt_sfxexec_done
inc mt_chnsfx,x
mt_sfxexec_wavechg:
sta mt_chnwave,x
sta <ghostwave,x
mt_sfxexec_done:
ldy #$00
lda (mt_temp1),y
sta <ghostad,x
iny
lda (mt_temp1),y
sta <ghostsr,x
iny
lda (mt_temp1),y
sta <ghostpulselo,x
sta <ghostpulsehi,x
rts
mt_sfxexec_fr1:
sta <ghostad,x
sta <ghostsr,x
bcc mt_loadregswave
mt_sfxexec_fr2:
lda #$09
bne mt_sfxexec_wavechg
.ENDIF
.ENDIF
.IF (NOWAVECMD == 0)
mt_execwavecmd:
and #$0f
sta <mt_temp1
lda mt_notetbl-2,y
sta <mt_temp2
ldy <mt_temp1
.IF ((NOTONEPORTA == 0) || (NOPORTAMENTO == 0) || (NOVIB == 0))
cpy #$05
bcs mt_execwavetick0
mt_execwavetickn:
.IF (.DEFINED(mt_effectnum))
sty mt_effectnum+1
.ENDIF
lda mt_effectjumptbl,y
sta mt_effectjump+1
ldy <mt_temp2
jmp mt_setspeedparam
.ENDIF
mt_execwavetick0:
lda mt_tick0jumptbl,y
sta mt_execwavetick0jump+1
lda <mt_temp2
mt_execwavetick0jump:
jsr mt_tick0_0
jmp mt_done
.ENDIF
.IF (NOEFFECTS == 0)
.IF (!.DEFINED(mt_tick0jumptbl))
mt_tick0jumptbl:
.BYTE (mt_tick0_0 % 256)
.BYTE (mt_tick0_12 % 256)
.BYTE (mt_tick0_12 % 256)
.BYTE (mt_tick0_34 % 256)
.BYTE (mt_tick0_34 % 256)
.BYTE (mt_tick0_5 % 256)
.BYTE (mt_tick0_6 % 256)
.BYTE (mt_tick0_7 % 256)
.BYTE (mt_tick0_8 % 256)
.BYTE (mt_tick0_9 % 256)
.BYTE (mt_tick0_a % 256)
.BYTE (mt_tick0_b % 256)
.BYTE (mt_tick0_c % 256)
.BYTE (mt_tick0_d % 256)
.BYTE (mt_tick0_e % 256)
.BYTE (mt_tick0_f % 256)
.ENDIF
.ENDIF
.IF (NOEFFECTS == 0)
.IF (!.DEFINED(mt_effectjumptbl))
.IF ((NOTONEPORTA == 0) || (NOPORTAMENTO == 0) || (NOVIB == 0))
mt_effectjumptbl:
.BYTE (mt_effect_0 % 256)
.BYTE (mt_effect_12 % 256)
.BYTE (mt_effect_12 % 256)
.BYTE (mt_effect_3 % 256)
.BYTE (mt_effect_4 % 256)
.ENDIF
.ENDIF
.ENDIF
.IF (!.DEFINED(mt_funktempotbl))
.IF (NOFUNKTEMPO == 0)
mt_funktempotbl:
.BYTE (8,5)
.ENDIF
.ENDIF
.IF ((NOEFFECTS == 0) || (NOWAVEDELAY == 0) || (NOTRANS == 0) || (NOREPEAT == 0) || (FIXEDPARAMS == 0) || (GHOSTREGS != 0) || (BUFFEREDWRITES != 0) || (NOCALCULATEDSPEED == 0))
mt_chnsongptr:
.BYTE (0)
mt_chntrans:
.BYTE (0)
mt_chnrepeat:
.BYTE (0)
mt_chnpattptr:
.BYTE (0)
mt_chnpackedrest:
.BYTE (0)
mt_chnnewfx:
.BYTE (0)
mt_chnnewparam:
.BYTE (0)
.IF (NUMCHANNELS > 1)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.IF (NUMCHANNELS > 2)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
mt_chnfx:
.BYTE (0)
mt_chnparam:
.BYTE (0)
mt_chnnewnote:
.BYTE (0)
mt_chnwaveptr:
.BYTE (0)
mt_chnwave:
.BYTE (0)
mt_chnpulseptr:
.BYTE (0)
mt_chnpulsetime:
.BYTE (0)
.IF (NUMCHANNELS > 1)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.IF (NUMCHANNELS > 2)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
mt_chnsongnum:
.BYTE (0)
mt_chnpattnum:
.BYTE (0)
mt_chntempo:
.BYTE (0)
mt_chncounter:
.BYTE (0)
mt_chnnote:
.BYTE (0)
mt_chninstr:
.BYTE (1)
mt_chngate:
.BYTE ($fe)
.IF (NUMCHANNELS > 1)
.BYTE (1,0,0,0,0,1,$fe)
.ENDIF
.IF (NUMCHANNELS > 2)
.BYTE (2,0,0,0,0,1,$fe)
.ENDIF
.IF ((GHOSTREGS == 0) || (NOCALCULATEDSPEED == 0))
mt_chnvibtime:
.BYTE (0)
mt_chnvibdelay:
.BYTE (0)
mt_chnwavetime:
.BYTE (0)
mt_chnfreqlo:
.BYTE (0)
mt_chnfreqhi:
.BYTE (0)
mt_chnpulselo:
.BYTE (0)
mt_chnpulsehi:
.BYTE (0)
.IF (NUMCHANNELS > 1)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.IF (NUMCHANNELS > 2)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.IF ((BUFFEREDWRITES != 0) || (FIXEDPARAMS == 0) || (NOCALCULATEDSPEED == 0))
mt_chnad:
.BYTE (0)
mt_chnsr:
.BYTE (0)
mt_chnsfx:
.BYTE (0)
mt_chnsfxlo:
.BYTE (0)
mt_chnsfxhi:
.BYTE (0)
mt_chngatetimer:
.BYTE (0)
mt_chnlastnote:
.BYTE (0)
.IF (NUMCHANNELS > 1)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.IF (NUMCHANNELS > 2)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.ENDIF
.ELSE
mt_chnvibtime:
.BYTE (0)
mt_chnvibdelay:
.BYTE (0)
mt_chnwavetime:
.BYTE (0)
mt_chnsfx:
.BYTE (0)
mt_chnsfxlo:
.BYTE (0)
mt_chnsfxhi:
.BYTE (0)
mt_chngatetimer:
.BYTE (0)
.IF (NUMCHANNELS > 1)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.IF (NUMCHANNELS > 2)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.ENDIF
.ELSE
mt_chnsongptr:
.BYTE (0)
mt_chnpattptr:
.BYTE (0)
mt_chnpackedrest:
.BYTE (0)
mt_chnnewnote:
.BYTE (0)
mt_chnwaveptr:
.BYTE (0)
mt_chnwave:
.BYTE (0)
mt_chnpulseptr:
.BYTE (0)
.IF (NUMCHANNELS > 1)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.IF (NUMCHANNELS > 2)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
mt_chnpulsetime:
.BYTE (0)
mt_chnpulselo:
.BYTE (0)
mt_chnpulsehi:
.BYTE (0)
mt_chnvibtime:
.BYTE (0)
mt_chnvibdelay:
.BYTE (0)
mt_chnfreqlo:
.BYTE (0)
mt_chnfreqhi:
.BYTE (0)
.IF (NUMCHANNELS > 1)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
.IF (NUMCHANNELS > 2)
.BYTE (0,0,0,0,0,0,0)
.ENDIF
mt_chnsongnum:
.BYTE (0)
mt_chnpattnum:
.BYTE (0)
mt_chntempo:
.BYTE (0)
mt_chncounter:
.BYTE (0)
mt_chnnote:
.BYTE (0)
mt_chninstr:
.BYTE (1)
mt_chngate:
.BYTE ($fe)
.IF (NUMCHANNELS > 1)
.BYTE (1,0,0,0,0,1,$fe)
.ENDIF
.IF (NUMCHANNELS > 2)
.BYTE (2,0,0,0,0,1,$fe)
.ENDIF
.ENDIF
.IF ((GHOSTREGS != 0) && (ZPGHOSTREGS == 0))
ghostregs: .BYTE (0,0,0,0,0,0,0, 0,0,0,0,0,0,0, 0,0,0,0,0,0,0, 0,0,0,0)
ghostfreqlo = ghostregs+0
ghostfreqhi = ghostregs+1
ghostpulselo = ghostregs+2
ghostpulsehi = ghostregs+3
ghostwave = ghostregs+4
ghostad = ghostregs+5
ghostsr = ghostregs+6
ghostfiltcutlow = ghostregs+21
ghostfiltcutoff = ghostregs+22
ghostfiltctrl = ghostregs+23
ghostfilttype = ghostregs+24
.ENDIF
