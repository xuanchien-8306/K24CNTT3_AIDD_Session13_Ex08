import {after, before, describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './server-helper.js';

describe('Recurring booking overlap prevention (incident S13 Ex08)', () => {
  let server;

  before(async () => {
    server = await startServer();
  });

  after(async () => {
    await server.stop();
  });

  it('detects conflict on a later week when single booking exists first, asks confirmation, and preserves existing booking', async () => {
    // Minh books single slot on 2027-03-29 09:00-10:00 in Phòng Sen (roomId 1)
    const singleRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 1,
        owner: 'Minh',
        title: 'Họp nhóm Minh',
        date: '2027-03-29',
        startTime: '09:00',
        endTime: '10:00',
      }),
    });
    assert.equal(singleRes.status, 201);

    // Hà tries to book weekly recurring starting 2027-03-22 for 3 weeks (03-22, 03-29, 04-05)
    const recurringRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 1,
        owner: 'Hà',
        title: 'Họp tuần Hà',
        date: '2027-03-22',
        startTime: '09:00',
        endTime: '10:00',
        repeatWeekly: true,
        weeks: 3,
      }),
    });

    // Must return 409 asking confirmation with exact conflictDates and availableDates
    assert.equal(recurringRes.status, 409);
    assert.equal(recurringRes.body.partialConflict, true);
    assert.deepEqual(recurringRes.body.conflictDates, ['2027-03-29']);
    assert.deepEqual(recurringRes.body.availableDates, ['2027-03-22', '2027-04-05']);

    // No bookings created for Hà yet, and Minh's booking is untouched
    const allBeforeConfirm = (await server.api('/api/bookings')).body;
    const onMarch29Before = allBeforeConfirm.filter(
      (b) => b.roomId === 1 && b.date === '2027-03-29' && b.status === 'booked',
    );
    assert.equal(onMarch29Before.length, 1);
    assert.equal(onMarch29Before[0].owner, 'Minh');
    assert.equal(onMarch29Before[0].title, 'Họp nhóm Minh');
    assert.equal(allBeforeConfirm.filter((b) => b.title === 'Họp tuần Hà').length, 0);

    // After user confirms skipConflicts: true, only available dates are booked
    const confirmedRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 1,
        owner: 'Hà',
        title: 'Họp tuần Hà',
        date: '2027-03-22',
        startTime: '09:00',
        endTime: '10:00',
        repeatWeekly: true,
        weeks: 3,
        skipConflicts: true,
      }),
    });
    assert.equal(confirmedRes.status, 201);
    assert.equal(confirmedRes.body.createdCount, 2);
    assert.deepEqual(confirmedRes.body.dates, ['2027-03-22', '2027-04-05']);

    // Verify no overlap on 2027-03-29 and Minh's booking is still intact
    const allAfterConfirm = (await server.api('/api/bookings')).body;
    const onMarch29After = allAfterConfirm.filter(
      (b) => b.roomId === 1 && b.date === '2027-03-29' && b.status === 'booked',
    );
    assert.equal(onMarch29After.length, 1);
    assert.equal(onMarch29After[0].owner, 'Minh');
  });

  it('detects partial time overlap on a later week of a recurring booking', async () => {
    const singleRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 2,
        owner: 'Minh',
        title: 'Họp lệch giờ',
        date: '2027-05-10',
        startTime: '09:30',
        endTime: '10:30',
      }),
    });
    assert.equal(singleRes.status, 201);

    const recurringRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 2,
        owner: 'Hà',
        title: 'Họp tuần phòng Trúc',
        date: '2027-05-03',
        startTime: '09:00',
        endTime: '10:00',
        repeatWeekly: true,
        weeks: 3,
      }),
    });

    assert.equal(recurringRes.status, 409);
    assert.equal(recurringRes.body.partialConflict, true);
    assert.deepEqual(recurringRes.body.conflictDates, ['2027-05-10']);
    assert.deepEqual(recurringRes.body.availableDates, ['2027-05-03', '2027-05-17']);
  });

  it('reports partialConflict when only the first week is occupied and later weeks are free', async () => {
    const blockerRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 3,
        owner: 'Minh',
        title: 'Chặn tuần 1',
        date: '2027-06-07',
        startTime: '14:00',
        endTime: '15:00',
      }),
    });
    assert.equal(blockerRes.status, 201);

    const recurringRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 3,
        owner: 'Hà',
        title: 'Lặp từ tuần bị chặn',
        date: '2027-06-07',
        startTime: '14:00',
        endTime: '15:00',
        repeatWeekly: true,
        weeks: 3,
      }),
    });

    assert.equal(recurringRes.status, 409);
    assert.equal(recurringRes.body.partialConflict, true);
    assert.deepEqual(recurringRes.body.conflictDates, ['2027-06-07']);
    assert.deepEqual(recurringRes.body.availableDates, ['2027-06-14', '2027-06-21']);
  });

  it('rejects single booking when recurring booking was created first (reversed order)', async () => {
    const recurringRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 2,
        owner: 'Hà',
        title: 'Lặp đặt trước',
        date: '2027-07-05',
        startTime: '10:00',
        endTime: '11:00',
        repeatWeekly: true,
        weeks: 3,
      }),
    });
    assert.equal(recurringRes.status, 201);

    const singleRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 2,
        owner: 'Minh',
        title: 'Lẻ đặt sau trùng tuần 2',
        date: '2027-07-12',
        startTime: '10:30',
        endTime: '11:30',
      }),
    });
    assert.equal(singleRes.status, 409);

    // Recurring booking remains intact
    const all = (await server.api('/api/bookings')).body;
    const onJuly12 = all.filter((b) => b.roomId === 2 && b.date === '2027-07-12' && b.status === 'booked');
    assert.equal(onJuly12.length, 1);
    assert.equal(onJuly12[0].owner, 'Hà');
  });
});
