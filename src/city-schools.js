// Shared announcement decisions are resolved and validated by the build entry point.
const districtData=JSON.parse($('district-data').textContent);
function districtsFor(village,neighborhood){return districtData[village+'/'+neighborhood]}
