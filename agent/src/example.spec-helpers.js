// A proposal as an agent writes one. Made up, like everything in this repository.
export const example = () => ({
	customer: {
		name: 'Beispiel Kunde GmbH',
		address: 'Kundenweg 7\n54321 Beispielstadt',
		country: 'DE'
	},
	lines: [
		{
			description: 'Beratung, November 2026',
			quantity: '2.5',
			unitPrice: { value: '100.00', currency: 'EUR' }
		}
	],
	deliveryDate: '2026-11-30',
	reference: { system: 'invoice-agent', id: 'beispiel-2026-11' }
});
