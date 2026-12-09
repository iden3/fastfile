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
});




