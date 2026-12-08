const mongoose = require('mongoose');

const skillSchema = new mongoose.Schema({
    number: { type: Number, required: true, min: 1, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 50 },
}, { timestamps: true });


module.exports = mongoose.model('Skill', skillSchema);