// The storage driver contract on the s3 driver, against the local Garage (R2 on staging and
// production).
import { useLocalS3Storage } from '../helpers/local-s3.js';
import { storageContract } from '../helpers/storage-contract.js';

await useLocalS3Storage();
storageContract('s3');
