package `in`.biocart.vendor.data

object DefaultCategories {
    val items = listOf(
        CategoryOption("cat-fert", "Organic Fertilizers"),
        CategoryOption("cat-coir", "Potting Mix"),
        CategoryOption("cat-care", "Plant Care"),
        CategoryOption("cat-seeds", "Seeds"),
        CategoryOption("cat-acc", "Gardening Accessories"),
        CategoryOption("cat-living", "Healthy Living"),
        CategoryOption("cat-instant", "Instant Foods"),
        CategoryOption("cat-micro", "Microbial Inoculants & Bio-fertilizers", "cat-fert"),
        CategoryOption("cat-soil", "Soil Conditioners & Amendments", "cat-coir"),
        CategoryOption("cat-pest", "Pest & Disease Control", "cat-care"),
        CategoryOption("cat-boosters", "Seed Treatment & Plant Boosters", "cat-seeds")
    )
}
