const mongoose = require('mongoose');
const { userRoles } = require('../utils/userRoles');

const { areas } = require('../utils/areas');

const employmentSchema = new mongoose.Schema({
    startDate: { type: Date },
    areas: [{ type: String, enum: Object.values(areas) }],
}, { _id: false });

const userSchema = new mongoose.Schema({
    userName: { type: String, required: true, unique: true },
    fullName: { type: String, required: true },
    position: { type: String },
    phoneNumber: { type: String },
    email: { type: String },
    address: { type: String },
    password: { type: String, required: true },
    role: { type: String, enum: Object.values(userRoles), required: true },
    // Ansættelsesoplysninger – bruges til planlægning af medarbejdere.
    // Alle felter er valgfri, så eksisterende brugere stadig er gyldige.
    employment: { type: employmentSchema, default: undefined },
    skills: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Skill' }],
    mustChangePassword: { type: Boolean, default: true },
    active: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('User', userSchema);