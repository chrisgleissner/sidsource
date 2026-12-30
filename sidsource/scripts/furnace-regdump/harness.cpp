// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

// Loads a module with Furnace's engine, plays each subsong tick by tick and writes the SID register writes of each tick
// as JSON. It drives the engine as Furnace's VGM export does: nextTick() without rendering audio, with the register
// dump of each chip switched on. The unit of time is the engine tick.
//
//   furnace-regdump <module.fur> <output.json> <max ticks per subsong> <passes>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <algorithm>
#include <chrono>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

// The playback functions of DivEngine are private: regdump.cmake compiles this file with -fno-access-control.
#include "engine/engine.h"
#include "engine/platform/c64.h"
#include "ta-log.h"

DivEngine e;

// Referenced by the engine and defined in main.cpp upstream.
void reportError(String what) { fprintf(stderr,"%s\n",what.c_str()); }

// Every exit is _Exit: the engine is not torn down, because its static destructors do not return after a failed load.
static int fail(const char* message) {
  fprintf(stderr,"furnace-regdump: %s\n",message);
  fflush(stderr);
  _Exit(1);
}

int main(int argc, char** argv) {
  if (argc!=5) return fail("usage: furnace-regdump <module.fur> <output.json> <max ticks> <passes>");
  const long maxTicks=atol(argv[3]);
  const int passes=atoi(argv[4]);
  logLevel=LOGLEVEL_ERROR;
  initLog(stderr);

  FILE* in=fopen(argv[1],"rb");
  if (in==NULL) return fail("cannot open the module");
  fseek(in,0,SEEK_END);
  const long length=ftell(in);
  fseek(in,0,SEEK_SET);
  if (length<1) return fail("the module is empty");
  unsigned char* bytes=new unsigned char[length];
  if (fread(bytes,1,length,in)!=(size_t)length) return fail("cannot read the module");
  fclose(in);

  e.preInit(true);
  e.setAudio(DIV_AUDIO_DUMMY);
  // load() takes ownership of the bytes.
  if (!e.load(bytes,(size_t)length,argv[1])) return fail(("cannot load the module: "+e.getLastError()).c_str());
  if (!e.init()) return fail("cannot start the engine");

  FILE* out=fopen(argv[2],"wb");
  if (out==NULL) return fail("cannot open the output");
  fprintf(out,"{\"systems\":[");
  bool supported=true;
  for (int i=0; i<e.song.systemLen; i++) {
    const DivSystem system=e.song.system[i];
    const bool c64=(system==DIV_SYSTEM_C64_6581 || system==DIV_SYSTEM_C64_8580);
    fprintf(out,"%s{\"c64\":%s",i?",":"",c64?"true":"false");
    if (c64) {
      DivPlatformC64* chip=(DivPlatformC64*)e.disCont[i].dispatch;
      fprintf(out,",\"model\":\"%s\",\"chipClock\":%d,\"restartTicks\":%d",chip->sidIs6581?"6581":"8580",(int)chip->chipClock,(int)chip->initResetTime);
    } else {
      supported=false;
    }
    fprintf(out,"}");
  }
  fprintf(out,"],\"subsongs\":[");

  const size_t subsongs=supported?e.song.subsong.size():0;
  for (size_t n=0; n<subsongs; n++) {
    e.stop();
    e.changeSongP(n);
    e.repeatPattern=false;
    e.setOrder(0);
    e.remainingLoops=-1;
    e.freelance=false;
    for (int i=0; i<e.song.systemLen; i++) {
      e.disCont[i].dispatch->getRegisterWrites().clear();
      e.disCont[i].dispatch->toggleRegisterDump(true);
    }
    // Resets the chips; these writes are the block of call 0.
    e.playSub(false);

    std::vector<unsigned> counts, writes;
    std::vector<long> loops;
    bool samples=false, rateChange=false;
    double rate=0;
    // Appends the writes made since the last block. Addresses from 0xffff0000 describe sample playback, not registers.
    auto take=[&]() {
      unsigned count=0;
      for (int i=0; i<e.song.systemLen; i++) {
        std::vector<DivRegWrite>& list=e.disCont[i].dispatch->getRegisterWrites();
        for (const DivRegWrite& w: list) {
          if (w.addr>=0xffff0000u) {
            if ((w.addr&0xff)==0) samples=true;
            continue;
          }
          writes.push_back((unsigned)i);
          writes.push_back(w.addr);
          writes.push_back(w.val&0xff);
          count++;
        }
        list.clear();
      }
      counts.push_back(count);
    };
    take();

    long ticks=0;
    bool stopped=false, ended=false;
    while (ticks<maxTicks) {
      const bool wrapped=e.nextTick(false,true);
      // The tick that reports the wrap already plays the first row of the next pass.
      if (wrapped && e.playing) {
        loops.push_back(ticks);
        if ((int)loops.size()>=passes) {
          ended=true;
          break;
        }
      }
      ticks++;
      if (ticks==1) rate=e.divider;
      else if (e.divider!=rate) rateChange=true;
      take();
      if (!e.playing) {
        stopped=true;
        break;
      }
    }

    fprintf(out,"%s{\"rate\":%.9f,\"ticks\":%ld,\"ended\":%s,\"stopped\":%s,\"samples\":%s,\"rateChange\":%s,\"loops\":[",
      n?",":"",rate,ticks,ended?"true":"false",stopped?"true":"false",samples?"true":"false",rateChange?"true":"false");
    for (size_t i=0; i<loops.size(); i++) fprintf(out,"%s%ld",i?",":"",loops[i]);
    fprintf(out,"],\"counts\":[");
    for (long i=0; i<=ticks; i++) fprintf(out,"%s%u",i?",":"",counts[i]);
    fprintf(out,"],\"writes\":[");
    size_t total=0;
    for (long i=0; i<=ticks; i++) total+=counts[i];
    for (size_t i=0; i<total*3; i++) fprintf(out,"%s%u",i?",":"",writes[i]);
    fprintf(out,"]}");
  }
  fprintf(out,"]}\n");
  const bool written=!ferror(out);
  if (fclose(out)!=0 || !written) return fail("cannot write the output");
  _Exit(0);
}
