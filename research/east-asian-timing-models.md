# Which AI should time Chinese, Japanese and Korean lyrics?

Written 31 December 2026. Research only: no code in the app was changed, and **no model was run or downloaded for this report**. Every accuracy figure below comes from somebody else's test, and the link says whose.

## Recommendation in plain words

**Don't download anything new yet. First try the app's older, smaller model (MMS) in a new way: give it the *sound* of each word in Latin letters instead of the characters.** MMS only knows the letters a to z, which is why it can't do these languages in the app today. If the app turns each Chinese character into its pinyin, Japanese into romaji, and Korean into Latin letters, MMS can follow them. On screen the lyrics would stay as they are.

| Language | Try first | Second choice |
|---|---|---|
| **Chinese, Mandarin** | MMS with pinyin | **song-mms v4**: the same model, trained further on Chinese singing. Somebody with Python has to convert the file once. |
| **Chinese, Cantonese** | MMS with jyutping (the Cantonese "pinyin") | **echora-kara** (see Korean). Nobody has published a Cantonese result for it. |
| **Japanese** | MMS with romaji | **NextFire's karaoke version of MMS**: slightly better on 20 real songs. It also needs a one-time conversion. |
| **Korean** | MMS with Latin letters | **echora-kara**: clearly better than MMS in the one Korean test found, and already converted. It needs more new code in the app. |

**Why this and not a newer model**

- In the best test I found, MMS with pinyin or jyutping put 82 to 97 % of the syllables within a tenth of a second of the hand-made timing, at both the start and the end. That was two Mandarin and two Cantonese songs ([source](https://github.com/zet-wu/lyric-auto-report/blob/main/reports/multilingual.md)).
- The well-known newer model, Qwen3-ForcedAligner, did worse than MMS on songs in every comparison I found.
- It costs the least: no new download for anyone who already has MMS, less graphics memory than the present model, and no Python.

**How sure is this?** Fairly sure that MMS with Latin letters works well on songs. **Not proven that it beats the present model**, because nobody has published a comparison of Omnilingual with anything else on singing. So test it first, as described below. If it doesn't win, stay with the present model.

**Two things to know**

- MMS and almost all the singing models may only be used **non-commercially**. That suits a free personal app, but not one that is sold. The present model (Omnilingual) has no such limit: it is Apache-2.0, according to this project's own notes.
- Japanese is the hardest to prepare, because the same kanji can be read in several ways. Automatic readings are right about 9 times out of 10.

## Comparison table

"Fits the app" means it can run from C# with ONNX Runtime on the 8 GB card, without Python on the PC. "Within 0.1 s" is the share of syllables or words timed that closely. **Figures from different tests can't be compared with each other**: the songs and the rules differ.

| Model | Languages here | Trained on | Best evidence on singing | Size | Licence of the model | Fits the app? |
|---|---|---|---|---|---|---|
| **Omnilingual 1B** (present) | all | speech | none found | about 2 GB | Apache-2.0 | yes, in use |
| **MMS 300M + Latin letters** | all | speech | Mandarin 82–97 %, Cantonese 87–95 %, Japanese 85 % within 0.1 s, start *and* end | small; 356 MB in another app's int8 form | CC BY-NC 4.0 | **yes, already supported** |
| **song-mms v4 / v5-ja** | Mandarin, Japanese | singing | Mandarin 30 ms average start error, own test on clean studio singing; Japanese about 290 ms | 1.2 GB; about 600 MB once converted (my estimate) | CC BY-NC-SA 4.0 | after one conversion |
| **NextFire karaoke MMS** | Japanese | karaoke | 86.8 % within 0.1 s, start and end, 20 songs | as MMS (same design) | CC BY-NC-SA 4.0 | after one conversion |
| **echora-kara 300M** | all (Japanese and Korean only checked by ear by its makers) | singing, full mixes | Korean 94 %, Chinese 94 %, Japanese 96 % within **0.3 s**, 5 songs each | about 380–415 MB | CC BY-NC 4.0 | yes, but needs new code; graphics card unproven |
| **HubertFA** | Mandarin, Japanese | singing | own phoneme scores only | not checked | Apache-2.0 | yes, with a lot of new code |
| **TIFA 1.0** | Mandarin, Cantonese, Japanese | singing | Mandarin 81 % and 93 % (2 songs) within 0.1 s | about 40 M parameters | CC BY-NC-SA 4.0 | partly; needs good line times first |
| **SOFA** + community models | Mandarin, Japanese, Cantonese; no Korean | singing | own phoneme scores only | not checked | mostly not stated | possible; older |
| **SingAlign** | Mandarin | singing | best phoneme scores against HubertFA and SOFA, own test | about 380 + 54 MB | non-commercial or unclear | hard |
| **STARS** | Mandarin | singing | slightly better than SOFA, own test | not checked | no licence found | hard |
| **HyperSync 420M** | all | singing (own claim) | 55 and 94 ms average on 2 Chinese songs, own test | 1.05 GB, 4–5 GB in use | CC BY-NC-SA 4.0 | not now: no ONNX, unusual design |
| **Qwen3-ForcedAligner 0.6B** | all | speech | worse than MMS in every test found | 0.6 B parameters | Apache-2.0 | possible, not worth it |
| **FireRedASR2-AED** | Mandarin, Cantonese | speech, some singing | none for timing | over 1 B parameters | Apache-2.0 | hard |
| **SenseVoice Small** | all | speech | none for timing | 941 MB | see its page | yes, but coarse steps |
| **FunASR fa-zh** | Mandarin | speech | none | 38 M parameters | not checked | not checked |
| **MFA** | Mandarin, Japanese, Korean | speech | worst in the STARS test | – | CC BY 4.0 | **no**: a Python/Kaldi program |

## How to read this report

- **"Source says"** marks what a linked page states. **"My conclusion"** marks my own reasoning.
- **Blocked here:** huggingface.co, arxiv.org, openreview.net, aclanthology.org and modelscope.cn could not be opened. Facts from those pages come from search-engine extracts and are marked **[extract]**. Check them on the page before relying on them, above all licences and file sizes.
- GitHub projects were read directly. File downloads from GitHub release pages were blocked too, so no model's size was checked by downloading it.
- ONNX is the file format the app already uses for its models. "Conversion" means turning a model into that format once. It needs Python, but on somebody else's computer, not on the PC that runs the app.

## Does writing the sound in Latin letters work better on singing?

**Source says**

- [lyric-auto-report](https://github.com/zet-wu/lyric-auto-report) (last change 28 November 2026) timed 26 real songs by hand and compared many tools. Its [table for other languages](https://github.com/zet-wu/lyric-auto-report/blob/main/reports/multilingual.md) gives these shares of syllables with both start and end within 0.1 s, for MMS with pinyin or jyutping plus a rule that lengthens the ends:

  | Song | Syllables | Voice separated with Demucs | Voice separated with BS Karaoke |
  |---|---|---|---|
  | Mandarin 1 | 494 | 84.0 % | 82.4 % |
  | Mandarin 2 | 282 | 92.9 % | 97.2 % |
  | Cantonese 1 (concert) | 433 | 89.6 % | 86.6 % |
  | Cantonese 2 | 215 | 88.8 % | 94.9 % |

- In the concert recording the *average* error was still about half a second (same page). **My conclusion:** most syllables were right and a few were far off, so averages alone mislead.
- Automatic pinyin was right for every character in both Mandarin songs, tones ignored. Automatic jyutping was right for about 98 %. Timing with automatic readings was practically as good as with hand-checked ones (same page).
- Plain MMS finds starts well but ends syllables much too early. The rule for ends is what makes both ends good ([details](https://github.com/zet-wu/lyric-auto-report/blob/main/reports/alignment-backends.md)).
- [Lyryc](https://github.com/Error0229/Lyryc/blob/main/docs/research/prealign/REPORT.md), another lyrics app without Python, tested MMS with Latin letters on 20 songs, five per language, against QQ Music's word times. The typical (median) error per character or syllable block was 0.080 s for Chinese, 0.066 s for Japanese and 0.074 s for Korean.
- [MelodyManiaSongMapper](https://github.com/GoellnerDaria/MelodyManiaSongMapper/blob/main/docs/forced-aligner-zero-length.md) found that Japanese needs real readings. The generic tool "uroman" reads kanji as if they were Mandarin, which made the timing slightly worse on its test song.
- One [Omnilingual aligner page](https://huggingface.co/Cis-Labs/omniasr-ctc-300m-forced-aligner) **[extract]** reports that native characters came within 10–30 ms of MMS on *speech*, except for Mandarin, with only four recordings per language.

**My conclusion**

- I found no test that puts characters and Latin letters side by side on singing with otherwise equal models. But every good, measured singing result I found for these four languages with this kind of model uses the sound, not the characters.
- That makes sense. The model has to match about 27 sounds that all songs share, instead of thousands of characters, many of which it rarely heard. When singing stretches a vowel, that vowel is still one of the 27.
- It would also explain the 1930 recording, where the present model heard 2 of 27 characters. The old sound quality may be just as much to blame, so that recording can't settle the question.

## The serious candidates

### 1. MMS 300M with Latin letters: first choice for all of them

- **What it is:** Meta's model for placing known text on sound. It answers every 20 ms, with the letters a to z and the apostrophe. The app already supports it (`AiTiming.cs`, file `mms_300m_fa_fp16.onnx`).
- **Trained on:** speech, not singing. The figures above show that it copes with singing anyway.
- **Accuracy on singing:** see the section above. On the 20 Japanese songs (8,911 kana), 84.9 % were within 0.1 s at both ends ([source](https://github.com/zet-wu/lyric-auto-report/blob/main/reports/alignment-backends.md)).
- **How fine:** the start and end of every letter, so per character, kana or syllable block.
- **Licence:** CC BY-NC 4.0, non-commercial ([ONNX version's page](https://huggingface.co/tatsu020/mms-300m-fa-onnx) **[extract]**).
- **Memory:** about 1.7 GB of graphics memory in [one test](https://github.com/GoellnerDaria/MelodyManiaSongMapper/blob/main/docs/forced-aligner-zero-length.md), under Python. The app's own use may differ.
- **Speed:** Lyryc needs about 50 s per 4-minute song on the *processor* alone ([source](https://github.com/Error0229/Lyryc/blob/main/docs/research/prealign/REPORT.md)). **My conclusion:** on the Nvidia card it should stay well inside the wanted half to one minute, voice separation aside. Lyryc found that separating the voice first brought no steady gain, so a run without it is worth a try too.

### 2. song-mms-aligner v4: second choice for Mandarin

**Source says**

- MMS trained further on studio singing in Chinese, Japanese and English. Same letters and same 20 ms steps, plus a small extra part that finds where the voice starts and stops ([training notes](https://github.com/youxin484/ktv-pipeline/blob/master/training/README.md), last change 15 December 2026).
- Own test on songs kept out of training, Mandarin: average start error 30 ms and end error 40 ms on clean recordings, 37 and 53 ms with echo and noise added.
- An earlier version (v3), for which more detail is given, had 82.9 % of starts within 0.05 s and 92.9 % within 0.1 s.
- Japanese is much weaker: about 290 ms on average. The special Japanese version (v5-ja) hardly changes that.
- Code: MIT. Model: CC BY-NC-SA 4.0, 1.2 GB per file ([model page](https://huggingface.co/xin33468/song-mms-aligner) **[extract]**).

**My conclusion**

- This is the most promising upgrade for Mandarin, and the easiest, because it is almost a drop-in replacement for the MMS file.
- I found no ONNX version. Conversion should be easy, since plain MMS has been converted, but nobody has shown it.
- The test was on clean studio voices with no music, by the authors themselves. No comparison with plain MMS on real songs was found, and no Cantonese or Korean training is mentioned.

### 3. NextFire's Japanese karaoke MMS: second choice for Japanese

**Source says**

- MMS trained further on Japanese karaoke, with romaji ([model page](https://huggingface.co/NextFire/mms-300m-ForcedAligner-karaoke-ja-Latn) **[extract]**, CC BY-NC-SA 4.0). The karaoke tool [yohane](https://github.com/Japan7/yohane) uses it as its standard model.
- On the 20 Japanese songs it reached 86.8 % within 0.1 s at both ends, against 84.9 % for plain MMS with the rule for ends ([source](https://github.com/zet-wu/lyric-auto-report/blob/main/reports/alignment-backends.md)).
- It is bad at Chinese: at best 55 % on the Mandarin songs in the [same project](https://github.com/zet-wu/lyric-auto-report/blob/main/reports/multilingual.md).

**My conclusion:** a real but small gain. Get the readings right with plain MMS first. No ONNX version was found; conversion should be easy, for the same reason as above.

### 4. echora-kara 300M: second choice for Korean, and worth watching for all

**Source says**

- It started from Meta's 300M Omnilingual model and was trained on complete songs with music, using Latin letters ([code](https://github.com/hcx-labs/echora-kara), AGPL-3.0, last change 23 November 2026; [model](https://huggingface.co/hcxlabs/echora-kara-300m) **[extract]**, CC BY-NC 4.0).
- Its makers measured only English, German, Spanish and French. Japanese and Korean were checked by ear on a few songs.
- [Lyryc](https://github.com/Error0229/Lyryc/blob/main/docs/research/prealign/ALIGNERS.md) tested it independently on 20 songs, without separating the voice first. MMS → echora, per character or block, from its result files ([MMS](https://github.com/Error0229/Lyryc/blob/main/research/prealign/results/score_prod.json), [echora](https://github.com/Error0229/Lyryc/blob/main/research/prealign/results/score_echo_clean.json)):

  | Language (5 songs each) | Typical error | Within 0.1 s | Within 0.3 s | More than 1 s off |
  |---|---|---|---|---|
  | Korean | 0.074 → 0.064 s | 62 → 70 % | 84 → 94 % | 8.9 → 2.5 % |
  | Chinese | 0.080 → 0.079 s | 59 → 60 % | 89 → 94 % | 4.2 → 1.4 % |
  | Japanese | 0.066 → 0.073 s | 67 → 63 % | 95 → 96 % | 1.6 → 0.3 % |

- An [ONNX version](https://huggingface.co/error0229/echora-kara-300m-onnx) exists **[extract]**. Lyryc uses it on Windows without Python, on the processor: 80–168 s per song including the download of the audio, about 415 MB on disk, 1.0–1.3 GB of memory ([source](https://github.com/Error0229/Lyryc/pull/19)).
- With an ordinary search for the best path, like this app's, it came out 0.2–0.5 s late. It needs its own method, [described without code](https://github.com/Error0229/Lyryc/blob/main/docs/research/prealign/echora-spec.md) by Lyryc.

**My conclusion**

- Its strength is that it seldom gets lost. It is not finer than MMS in Chinese or Japanese.
- For Korean it is the best measured choice I found, but that rests on five songs.
- The published ONNX files are in a compressed form (int8) that may not run on the graphics card through DirectML. Nobody has shown it either way.
- The program code is AGPL, so it must not be copied into the app. The written description could be followed instead.

### 5. HubertFA, TIFA, SOFA, SingAlign, STARS: tools made for singing

These were made for people who build singing voices. They need the text as phonemes and are meant for short pieces, so the app would need good line times first.

- **[HubertFA](https://github.com/wolfgitpr/HubertFA)** (last change 19 March 2026). *Source says:* ONNX version from December 2025 for Mandarin, Japanese and English; the maintainer says code and models are both [Apache-2.0](https://github.com/wolfgitpr/HubertFA/discussions/17). No Korean, and no Cantonese in the released model. *My conclusion:* the best choice if the app should ever be sold, but a lot of work.
- **[TIFA](https://github.com/openvpi/TIFA)** (last change 26 December 2026), which HubertFA's maintainer now recommends. *Source says:* its makers rate it "Excellent" for Mandarin, "Good" for Japanese and "Moderate" for Cantonese. It handles about one minute at a time. The code is MIT, the model CC BY-NC-SA 4.0 ([release page](https://github.com/openvpi/TIFA/releases/tag/v1.0.0)). In the [independent test](https://github.com/zet-wu/lyric-auto-report/blob/main/reports/multilingual.md) it got 81.4 % and 93.3 % on the two Mandarin songs, no better than MMS. Version 1.0.1 added ONNX export ([releases](https://github.com/openvpi/TIFA/releases)), and [tifa.cpp](https://github.com/KakaruHayate/tifa.cpp) runs it without Python. *My conclusion:* interesting later for polishing lines that are already well placed.
- **[SOFA](https://github.com/qiuqiao/SOFA)** (last change 2 September 2026). *Source says:* community models exist for [Mandarin](https://github.com/qiuqiao/SOFA/discussions/16), [Japanese](https://github.com/qiuqiao/SOFA/discussions/2) (an early test version) and [Cantonese](https://github.com/qiuqiao/SOFA/discussions/37), which its own author calls barely usable. I found none for Korean. *My conclusion:* overtaken by the two above.
- **[SingAlign](https://huggingface.co/pymaster/SingAlign)** **[extract]**. *Source says:* Mandarin only. Its own test has a boundary error of 0.174, against 0.222 for HubertFA and 0.290 for SOFA (lower is better), but HubertFA is slightly better at the finest 20 ms level. The page itself warns that part of the training recordings belong to others. *My conclusion:* no ONNX, unclear rights; leave it.
- **[STARS](https://github.com/gwx314/STARS)** (last change 18 August 2026). *Source says:* Chinese, and Chinese mixed with English. Its [paper](https://arxiv.org/abs/2507.06670) **[extract]** gives a boundary error of 18.6 % against 20.9 % for SOFA and 40.3 % for MFA. *My conclusion:* Python only, needs a second model for pitch, and I found no licence file; leave it.

### 6. HyperSync 420M: the one to watch

- **Source says:** a new model (code last changed 15 December 2026) that takes Chinese, Cantonese, Japanese and Korean text directly, gives starts and ends in 10 ms steps, and needs 4.1–5.0 GB of graphics memory. In its own test, two Chinese songs had average errors of 55 and 94 ms, and all 20 songs together 171 ms. Code Apache-2.0, model CC BY-NC-SA 4.0 ([project](https://github.com/HyperAGILab/HyperSync)).
- **My conclusion:** the figures are its makers' own, there is no ONNX version, and the unusual design makes conversion hard. Look again in a few months.

### 7. Smaller or weaker finds

- **[karatimer](https://github.com/Jerry-at-GH/karatimer)** (Japanese, English): reports 93.3 % within 0.1 s on the same 20 Japanese songs, its own figure. It needs Linux, Python and preferably a 16 GB card. **Not usable here.**
- **[urktv-align-cmn](https://huggingface.co/urktv/urktv-align-cmn)** **[extract]** (Mandarin, ONNX): trained and tested on AI-made songs only, and places about three quarters of the lines. Too weak.
- **[Musicat](https://github.com/gomtos/musicat-public)** (Korean, ONNX, tuned for singing): its licence allows use in the Musicat app only. **Not allowed here.**

## Speech models that were checked

- **[Qwen3-ForcedAligner 0.6B](https://github.com/QwenLM/Qwen3-ASR)** (Apache-2.0). *Source says:* all four languages, in 80 ms steps; good on speech (33 ms Chinese, 42 ms Japanese, 37 ms Korean, [its report](https://github.com/QwenLM/Qwen3-ASR/blob/main/assets/Qwen3_ASR.pdf)). On songs:
  - [MelodyMania](https://github.com/GoellnerDaria/MelodyManiaSongMapper/blob/main/docs/forced-aligner-zero-length.md): 71 % of words within 0.3 s, against 85 % for MMS. Its Japanese songs: 65 against 80 %.
  - [Lyryc](https://github.com/Error0229/Lyryc/blob/main/docs/research/prealign/ALIGNERS.md): worse than MMS on every track tried.
  - [Encore](https://github.com/EncoreKaraoke/Encore/pull/5687), a karaoke program: typical error 61 against 38 ms, on English songs.
  - *My conclusion:* not for songs.
- **[FireRedASR2-AED](https://github.com/FireRedTeam/FireRedASR2S)** (Apache-2.0, last change 2 June 2026). *Source says:* recognises Mandarin, Cantonese and singing, and gives times for the text *it* heard. *My conclusion:* placing known text would need custom work, and nobody has measured its timing on songs.
- **[SenseVoice Small](https://github.com/FunAudioLLM/SenseVoice)**. *Source says:* all four languages; [ONNX, 941 MB](https://huggingface.co/OpenVoiceOS/sensevoice-small-onnx) **[extract]**. Its code counts time in 60 ms steps. *My conclusion:* three times coarser than MMS, with no measured timing on songs.
- **FunASR fa-zh.** *Source says:* a small Mandarin speech model, about 69 ms average shift on speech ([paper](https://arxiv.org/abs/2305.11013) **[extract]**). It lost its place badly on long recordings in [Qwen's report](https://github.com/QwenLM/Qwen3-ASR/blob/main/assets/Qwen3_ASR.pdf). *My conclusion:* nothing suggests it would suit songs.
- **MFA (Montreal Forced Aligner).** *Source says:* [Mandarin](https://huggingface.co/MontrealCorpusTools/mandarin_mfa), Japanese and Korean models under CC BY 4.0 **[extract]**. I couldn't confirm a Cantonese one. *My conclusion:* it is a Python/Kaldi program without ONNX, so it can't be used here, and it did worst on singing in the STARS paper.
- **Models for one language (wav2vec2, ReazonSpeech, NVIDIA NeMo, Charsiu).** *Source says:* ONNX versions exist for [Japanese](https://huggingface.co/parseh/aligner-ja), [Korean](https://huggingface.co/diarizeapp/wav2vec2-aligner-ko) and [Charsiu](https://huggingface.co/mnaoizyyy/charsiu-js-models), and NVIDIA has a [Japanese model](https://huggingface.co/nvidia/parakeet-tdt_ctc-0.6b-ja) trained on speech, all **[extract]**. *My conclusion:* I found no timing figures on singing for any of them. I only looked briefly at NeMo and Charsiu, so something may be missing there.

## Published research

- [DeepSinger](https://arxiv.org/abs/2007.04590) **[extract]** (2020) aligned Chinese, Cantonese and English songs with a model trained on singing. I found no ready model that this app could use.
- [Adapting Whisper for Mandarin lyrics](https://arxiv.org/abs/2311.12488) **[extract]** (2023) trained Whisper on a few hours of sung Mandarin, for timing per character. Its [models are public](https://zenodo.org/records/10373790). I couldn't read its accuracy table reliably, so I give no figure.
- [ARIA](https://aclanthology.org/2026.findings-emnlp.695.pdf) **[extract]** (2026) is a collection of timed Cantonese singing. It is useful for testing or training, but it isn't a model.

## A fair test: MMS with Latin letters against the present model

**What has to be the same for both:** the recording, the separated voice, the lines, the code that places the text, and the rule for ends. Only the model and the spelling may differ. The app's `--ai-check` command already runs a sound file with a list of lines, `--omni` chooses the present model, and `--cache` keeps the separated voice so that both hear exactly the same sound.

1. **Songs.** At least 5 Mandarin, 3 Cantonese, 3 Japanese and 3 Korean, slow and fast, different singers, some with loud music. Don't decide on the 1930 recording. Use your own recordings or music whose licence allows it.
2. **A ready-made extra.** [GTSinger](https://github.com/AaronZ345/GTSinger) has studio singing with hand-checked timing in Chinese, Japanese and Korean (no Cantonese listed); its own [licence](https://github.com/AaronZ345/GTSinger/blob/main/dataset_license.md) applies. It has no music behind the voice, so it is easier than real songs. It can't judge song-mms or TIFA fairly, because both were trained on it.
3. **The right answer.** In each real song, mark by hand when at least 100 characters start, spread over the whole song. Do this *before* seeing any result.
4. **Two rounds.** First with correct line times given, which tests the fine timing. Then with only the text, which tests whether the model finds its way.
5. **What to count,** per song and per language:
   - share of characters starting within 0.1 s and within 0.3 s,
   - the typical (median) error,
   - share of lines more than 1 s off,
   - characters that got no time at all, counted as misses,
   - time needed and graphics memory.
6. **Decide the rule beforehand.** My suggestion: change a language to MMS only if it has at least 5 percentage points more characters within 0.1 s, no more lines that are 1 s off, and wins in most of the songs.
7. **Look and listen.** Play a few songs with both timings without knowing which is which, and note which looks better.
8. **For Japanese,** run MMS twice: with automatic readings and with corrected ones. That shows whether mistakes come from the model or from the readings.

## What would have to change in the app, roughly

1. **Turn text into sound (new).** The lyrics part of the app is TypeScript, so small ready-made libraries can do it without Python. Versions and licences are from the npm registry:

   | For | Library | Licence | Note |
   |---|---|---|---|
   | Mandarin | [pinyin-pro](https://www.npmjs.com/package/pinyin-pro) | MIT | about 1 MB; leave out the tones |
   | Cantonese | [to-jyutping](https://www.npmjs.com/package/to-jyutping) | BSD-2-Clause | about 1.3 MB; leave out the tone numbers |
   | Japanese kana | [wanakana](https://www.npmjs.com/package/wanakana) | MIT | small |
   | Japanese kanji | [kuromoji](https://www.npmjs.com/package/kuromoji) | Apache-2.0 | 41 MB because of its dictionary |
   | Korean | [hangul-romanization](https://www.npmjs.com/package/hangul-romanization) or [es-hangul](https://www.npmjs.com/package/es-hangul) | MIT | must follow the pronunciation, not only the spelling |

   For kanji, Windows' own Japanese reader is worth trying first: it did best among the automatic readers in [one comparison](https://github.com/zet-wu/lyric-auto-report/blob/main/reports/auto-reading.md), with about 94 % of the kanji pieces right, and it adds nothing to the download.
2. **Choose the language per song.** Mandarin and Cantonese share their characters but sound different, so the app must know which one is sung. If the lyrics or song details don't tell, it could try both and keep the one the model hears better.
3. **Send the sound along with the text.** The app already splits these lyrics into characters (`lyrics/src/units.ts`). Each piece would also carry its sound. Only the timing uses it; the screen doesn't change.
4. **Use the sound when placing words.** In `AiTiming.cs`, the parts that turn words into letters (`Letters`, `LettersAt`), place lines (`PlaceLines`) and find the lines in a whole song (`RoughTimes`) would use it. All letters of "zhong", for example, belong to one character.
5. **Offer MMS for these languages.** Today only the characters Omnilingual hears are offered to the AI.
6. **Ends.** MMS stops too early, so a character should last until the next one starts or the voice stops. The app already has code that looks for this (`VoiceStops`, `HeldOn`), but it needs checking with these languages.
7. **Later, if wanted:** a separate model file per language (song-mms for Mandarin, NextFire for Japanese), which should fit the same code once converted. echora-kara would need its own placing method, so it is a bigger job.

**In short:** the first step is a medium-sized change with no new model. Most of the work is in good readings for Japanese and in telling Mandarin from Cantonese. Keep Omnilingual for the other scripts, and as the choice for any language where the test doesn't show MMS ahead.
