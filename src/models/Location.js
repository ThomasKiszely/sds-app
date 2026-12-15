const mongoose = require("mongoose");

const locationSchema = new mongoose.Schema({
    customerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Customer",
        required: true
    },

    name: {
        type: String,
        required: true
    },

    address: {
        type: String,
        required: true
    },

    // Udledes af adressen og afgør bygningens område på planlægningstavlen
    postalCode: { type: String, trim: true },

    contactPerson: {
        name: String,
        phone: String,
        email: String
    },

    createdAt: {
        type: Date,
        default: Date.now
    }
});

module.exports = mongoose.model("Location", locationSchema);
