import fs from "fs";
import * as testUtils from "./testUtils.js";
import * as fastFile from "../src/fastfile.js";

import assert from "assert";
import * as chai from "chai";
import chaiAsPromised from "chai-as-promised";

chai.use(chaiAsPromised);
const expect = chai.expect;

describe("fastfile testing suite for osfile", function () {
    let fileName = "test_osfile.bin";

    this.timeout(100000);

    let str1 = "0123456789";
    let str2 = "Hi_there";
    let str3 = "/!!--::**";

    it("should read valid strings from file", async () => {
        let fd = await fastFile.createOverride(fileName);

        await testUtils.writeFakeStringToFile(fd, fd.pageSize - 11);

        await testUtils.writeStringToFile(fd, str1);
        await testUtils.writeStringToFile(fd, str2);
        await testUtils.writeStringToFile(fd, str3);

        let str = await fd.readString(fd.pageSize - 11);
        assert.strictEqual(str, str1);

        str = await fd.readString();
        assert.strictEqual(str, str2);

        str = await fd.readString();
        assert.strictEqual(str, str3);

        await fd.close();

        assert(fs.existsSync(fileName));

        await fs.promises.unlink(fileName);
    });

    it("should throw error when try to read a closed file", async () => {
        let fd = await fastFile.createOverride(fileName);
        await fd.close();
        expect(fd.readString(0)).to.be.rejectedWith("Reading a closing file");
        await fs.promises.unlink(fileName);
    });

    it("should not give more promises than its limit to Promise.all in a read of many pages", async () => {
        // Promise.all fails with more than 2^21 promises, and a read that is bigger than the
        // cache loads all its pages at once. Here the limit is lowered, so 1024 pages are enough
        const data = new Uint8Array(1024*4096);
        for (let i=0; i<data.length; i++) data[i] = (i*7 + (i >> 9)) & 0xFF;
        await fs.promises.writeFile(fileName, data);

        const fd = await fastFile.readExisting(fileName, 1024, 4096);
        fd.maxPromises = Math.ceil(Math.sqrt(fd.totalPages));
        assert(fd.totalPages > fd.maxPromises);

        const all = Promise.all;
        let maxPromises = 0;
        Promise.all = function (promises) {
            maxPromises = Math.max(maxPromises, promises.length);
            return all.call(Promise, promises);
        };
        let buff;
        try {
            buff = await fd.read(data.length, 0);
        } finally {
            Promise.all = all;
        }

        assert(maxPromises > 0);
        assert(maxPromises <= fd.maxPromises, `Promise.all got ${maxPromises} promises and the limit is ${fd.maxPromises}`);
        assert(Buffer.compare(buff, data) == 0);

        await fd.close();
        await fs.promises.unlink(fileName);
    });

    it("should not pile up calls to the load of pages in a write of many pages", async () => {
        // A write of more pages than the cache has goes in rounds: it waits for the pages
        // that are written to the disk to load the next ones. Each round used to leave one
        // more call to _triggerLoad that repeated itself in every turn of the event loop,
        // so the time grew with the square of the number of pages
        const fd = await fastFile.createOverride(fileName, 1 << 15, 1 << 12);
        const nPages = 2048;
        assert(nPages >= 100*fd.maxPagesLoaded);

        const data = new Uint8Array(nPages*fd.pageSize);
        for (let i=0; i<data.length; i++) data[i] = (i*11 + (i >> 10)) & 0xFF;

        // Counts the calls to _triggerLoad in each turn of the event loop
        const triggerLoad = fd._triggerLoad;
        let calls = 0;
        let maxCalls = 0;
        fd._triggerLoad = function () {
            calls ++;
            return triggerLoad.call(this);
        };
        let counting = true;
        const nextTurn = () => {
            maxCalls = Math.max(maxCalls, calls);
            calls = 0;
            if (counting) setImmediate(nextTurn);
        };
        setImmediate(nextTurn);

        try {
            await fd.write(data, 0);
        } finally {
            counting = false;
        }
        await fd.close();

        // With only one call scheduled at a time there is one in a turn, and the limit
        // here leaves some room. Without it there are as many as rounds of writes, more
        // than 200 in this write
        assert(maxCalls > 0);
        assert(maxCalls <= 4, `_triggerLoad was called ${maxCalls} times in one turn of the event loop`);

        const written = await fs.promises.readFile(fileName);
        assert(Buffer.compare(written, data) == 0);

        await fs.promises.unlink(fileName);
    });
});




