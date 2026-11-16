const mongoose = require('mongoose');
const dotenv = require('dotenv');
const Test = require('./models/Test');
const fs = require('fs');
const path = require('path');

dotenv.config();

const updateTests = async () => {
    try {
        // 1. Update JSON file
        const testsFilePath = path.join(__dirname, 'qestions', 'test-platform.tests.json');
        if (fs.existsSync(testsFilePath)) {
            const rawData = fs.readFileSync(testsFilePath, 'utf8');
            const tests = JSON.parse(rawData);
            
            let changed = false;
            for (const test of tests) {
                if (test.difficulty === 'Intermediate') {
                    if (test.isFree !== false) {
                        test.isFree = false;
                        changed = true;
                    }
                }
            }
            
            if (changed) {
                fs.writeFileSync(testsFilePath, JSON.stringify(tests, null, 2), 'utf8');
                console.log('Updated test-platform.tests.json successfully.');
            } else {
                console.log('No changes needed for test-platform.tests.json.');
            }
        }

        // 2. Update Database
        if (process.env.MONGODB_URI) {
            await mongoose.connect(process.env.MONGODB_URI, {
                useNewUrlParser: true,
                useUnifiedTopology: true,
            });

            const result = await Test.updateMany(
                { difficulty: 'Intermediate' },
                { $set: { isFree: false } }
            );

            console.log(`Updated ${result.modifiedCount} tests to premium in the database.`);
            mongoose.connection.close();
        } else {
            console.log('MONGODB_URI not found. Skipping database update.');
        }

    } catch (error) {
        console.error('Error updating tests:', error);
    }
};

updateTests();
