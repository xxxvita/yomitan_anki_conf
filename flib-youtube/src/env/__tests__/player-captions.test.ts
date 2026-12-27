/*
 * Copyright (C) 2023-2025  Yomitan Authors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */
import {describe, expect, it, vi} from 'vitest';
import type {CaptionsAnswer, Command} from '../../bridge/protocol';
import type {BridgeClient} from '../yt-fake';
import {createPlayerCaptions, noSubtitlesNote} from '../player-captions';

const ID = 'vidAAAAAAAA';
const request = (path = `/api/youtube/subtitles?v=${ID}`, method = 'GET') => ({action: 'flibYoutubeFetch' as const, path, method, headers: {}, body: null});
const answer = (status: number, body = '') => ({status, statusText: '', headers: [] as Array<[string, string]>, body});

function setup({open = true, supported = true} = {}) {
    const commands: Command[] = [];
    let listener: ((a: CaptionsAnswer) => void) | null = null;
    const bridge = {
        snapshot: vi.fn(), onEvent: vi.fn(),
        command: (c: Command) => { commands.push(c); },
        ...(supported ? {onCaptions: (cb: (a: CaptionsAnswer) => void) => { listener = cb; return () => { listener = null; }; }} : {}),
    } as unknown as BridgeClient;
    const captions = createPlayerCaptions(bridge, () => open);
    const last = () => commands.filter((c) => c.name === 'readCaptions').at(-1) as {requestId: number, videoId: string};
    const reply = (result: CaptionsAnswer['result'], over: Partial<CaptionsAnswer> = {}) => { listener?.({videoId: last().videoId, requestId: last().requestId, result, ...over}); };
    return {captions, commands, reply};
}
const good: CaptionsAnswer['result'] = {ok: true, asr: false, cues: [{start: 1, end: 2, text: 'Hi'}]};

describe('createPlayerCaptions', () => {
    it.each([404, 503, 500, 0])('the site answers %i: the player\'s captions in the site\'s form', async (status) => {
        const t = setup();
        const filled = t.captions.fill(request(), answer(status));
        t.reply(good);
        const got = await filled;
        expect(got.status).toBe(200);
        expect(got.headers).toContainEqual(['x-subtitle-source', 'youtube_player']);
        expect(JSON.parse(got.body)).toEqual({video_id: ID, source_language: 'en', cues: [{start: 1, end: 2, text_en: 'Hi', text_ru: ''}]});
        expect(t.captions.isFromPlayer(ID)).toBe(true);
    });
    it('ours stay ours: the player is not asked; so for other requests and refusals', async () => {
        const t = setup();
        const ours = answer(200, JSON.stringify({cues: [{start: 0, end: 1, text_en: 'x', text_ru: ''}]}));
        expect(await t.captions.fill(request(), ours)).toBe(ours);
        for (const [r, a] of [[request('/api/examples?v=1'), answer(404)], [request(undefined, 'POST'), answer(404)], [request(), answer(403)], [request('/api/youtube/subtitles'), answer(404)]] as const) {
            expect(await t.captions.fill(r, a)).toBe(a);
        }
        expect(t.commands).toEqual([]);
        expect(t.captions.isFromPlayer(ID)).toBe(false);
    });
    it('an answer of ours without English lines counts as none', async () => {
        const t = setup();
        const filled = t.captions.fill(request(), answer(200, '{"cues":[{"text_en":"","text_ru":"Да"}]}'));
        t.reply(good);
        expect(JSON.parse((await filled).body).cues[0].text_en).toBe('Hi');
    });
    it.each([404, 503])('the site answers %i and the video has no English track: «none» for good, with its own note, for later requests too', async (status) => {
        const t = setup();
        const filled = t.captions.fill(request(), answer(status, '{"retry_after":5}'));
        t.reply({ok: false, reason: 'no_english'});
        expect((await filled).status).toBe(404);
        expect((await t.captions.fill(request(), answer(status))).status).toBe(404);
        expect(t.commands).toHaveLength(1);
        expect(noSubtitlesNote(ID)).toContain('нет английских субтитров');
        expect(t.captions.isFromPlayer(ID)).toBe(false);
        // English lines that come later (the panel opened again) take the note away.
        t.captions.cancel();
        const again = t.captions.fill(request(), answer(status));
        t.reply(good);
        expect((await again).status).toBe(200);
        expect(noSubtitlesNote(ID)).toBeNull();
    });
    it.each([
        ['the player got no text', answer(503), 'empty'],
        ['the player got no text', answer(404), 'empty'],
        ['the site failed', answer(500), 'no_english'],
        ['the site cannot be reached', answer(0), 'no_english'],
        ['the site has Russian lines', answer(200, '{"cues":[{"text_en":"","text_ru":"Да"}]}'), 'no_english'],
    ] as const)('%s: the site\'s own answer, no note', async (_, own, reason) => {
        const t = setup();
        const path = '/api/youtube/subtitles?v=vidCCCCCCCC';
        const filled = t.captions.fill(request(path), own);
        t.reply({ok: false, reason});
        expect(await filled).toBe(own);
        expect(await t.captions.fill(request(path), own)).toBe(own);
        expect(noSubtitlesNote('vidCCCCCCCC')).toBeNull();
    });
    it('a late answer for a video the panel has left reads nothing; an old bridge neither', async () => {
        for (const t of [setup({open: false}), setup({supported: false})]) {
            const none = answer(404);
            expect(await t.captions.fill(request(), none)).toBe(none);
            expect(t.commands).toEqual([]);
        }
    });
    it('another video: the running read ends with the site\'s answer, and its reply is not taken for the new one', async () => {
        const t = setup();
        const none = answer(404);
        const first = t.captions.fill(request(), none);
        const second = t.captions.fill(request('/api/youtube/subtitles?v=vidBBBBBBBB'), none);
        expect(await first).toBe(none);
        t.reply(good, {requestId: 1, videoId: ID});
        t.reply(good);
        expect(JSON.parse((await second).body).video_id).toBe('vidBBBBBBBB');
        expect(t.commands.map((c) => c.name)).toEqual(['readCaptions', 'cancelCaptions', 'readCaptions']);
    });
    it('a late answer to an earlier request for the same video joins the running read', async () => {
        const t = setup();
        const first = t.captions.fill(request(), answer(404));
        const second = t.captions.fill(request(), answer(404));
        t.reply(good);
        expect([(await first).status, (await second).status]).toEqual([200, 200]);
        expect(t.commands).toHaveLength(1);
    });
    it('after a failed read the retries of a 503 do not ask the player again, until the panel is mounted anew', async () => {
        const t = setup();
        const filled = t.captions.fill(request(), answer(503));
        t.reply({ok: false, reason: 'empty'});
        await filled;
        expect((await t.captions.fill(request(), answer(503))).status).toBe(503);
        expect(t.commands).toHaveLength(1);
        t.captions.cancel();
        void t.captions.fill(request(), answer(503));
        expect(t.commands).toHaveLength(2);
    });
    it('cancel() and dispose() free the waiting request', async () => {
        const t = setup();
        const none = answer(404);
        const filled = t.captions.fill(request(), none);
        t.captions.dispose();
        expect(await filled).toBe(none);
    });
});
